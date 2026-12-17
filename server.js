const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  maxHttpBufferSize: 1e7 // 10 MB for audio chunks
});

const PORT = process.env.PORT || 3000;

// Serve static assets from public/
app.use(express.static(path.join(__dirname, 'public')));

// Helper to get local network IP
function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface = interfaces[devName];
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (alias.family === 'IPv4' && !alias.internal) {
        return alias.address;
      }
    }
  }
  return 'localhost';
}

const localIp = getLocalIp();

// Default Channels
const channels = {
  'ch-1': { id: 'ch-1', name: 'Alpha - Dispatch', freq: '462.5625 MHz', users: {}, currentSpeaker: null, history: [] },
  'ch-2': { id: 'ch-2', name: 'Bravo - Tactical', freq: '462.5875 MHz', users: {}, currentSpeaker: null, history: [] },
  'ch-3': { id: 'ch-3', name: 'Charlie - Recon', freq: '462.6125 MHz', users: {}, currentSpeaker: null, history: [] },
  'ch-4': { id: 'ch-4', name: 'Delta - Air Support', freq: '462.6375 MHz', users: {}, currentSpeaker: null, history: [] },
  'ch-99': { id: 'ch-99', name: 'SOS - Emergency Guard', freq: '467.5625 MHz', users: {}, currentSpeaker: null, history: [] }
};

// Active transmissions buffer (socketId -> { channelId, user, startTime, chunks })
const activeTransmissions = new Map();

// API endpoint to get server info & local IP
app.get('/api/info', (req, res) => {
  res.json({
    localIp,
    port: PORT,
    channels: Object.values(channels).map(ch => ({
      id: ch.id,
      name: ch.name,
      freq: ch.freq,
      userCount: Object.keys(ch.users).length,
      currentSpeaker: ch.currentSpeaker
    }))
  });
});

io.on('connection', (socket) => {
  let currentUser = {
    id: socket.id,
    callsign: 'Operator-' + socket.id.slice(0, 4).toUpperCase(),
    avatar: 'military',
    battery: Math.floor(Math.random() * 20) + 80,
    radarAngle: Math.floor(Math.random() * 360),
    radarDistance: Math.floor(Math.random() * 80) + 15
  };
  let currentChannelId = 'ch-1';

  // Join Channel
  socket.on('join_channel', ({ channelId, user }) => {
    if (user) {
      currentUser = { ...currentUser, ...user, id: socket.id };
    }

    // Leave previous channel room
    if (currentChannelId && channels[currentChannelId]) {
      socket.leave(currentChannelId);
      delete channels[currentChannelId].users[socket.id];
      if (channels[currentChannelId].currentSpeaker === socket.id) {
        channels[currentChannelId].currentSpeaker = null;
        io.to(currentChannelId).emit('ptt_ended', { user: currentUser });
      }
      io.to(currentChannelId).emit('channel_users', {
        channelId: currentChannelId,
        users: Object.values(channels[currentChannelId].users)
      });
    }

    // Ensure target channel exists (allow custom channels)
    if (!channels[channelId]) {
      channels[channelId] = {
        id: channelId,
        name: `Custom [${channelId}]`,
        freq: `${(460 + Math.random() * 10).toFixed(4)} MHz`,
        users: {},
        currentSpeaker: null,
        history: []
      };
    }

    currentChannelId = channelId;
    socket.join(channelId);
    channels[channelId].users[socket.id] = currentUser;

    // Send channel info, users, and recent transmission history
    socket.emit('channel_joined', {
      channel: {
        id: channels[channelId].id,
        name: channels[channelId].name,
        freq: channels[channelId].freq,
        currentSpeaker: channels[channelId].currentSpeaker
      },
      users: Object.values(channels[channelId].users),
      history: channels[channelId].history.slice(-30) // last 30 transmissions
    });

    // Notify other channel users
    socket.to(channelId).emit('user_joined', {
      user: currentUser,
      users: Object.values(channels[channelId].users)
    });
  });

  // Update User Profile
  socket.on('update_profile', (profile) => {
    currentUser = { ...currentUser, ...profile };
    if (currentChannelId && channels[currentChannelId]) {
      channels[currentChannelId].users[socket.id] = currentUser;
      io.to(currentChannelId).emit('channel_users', {
        channelId: currentChannelId,
        users: Object.values(channels[currentChannelId].users)
      });
    }
  });

  // PTT Start
  socket.on('ptt_start', ({ channelId, user, isEmergency }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    // Check if channel is busy (unless emergency override)
    if (targetChannel.currentSpeaker && targetChannel.currentSpeaker !== socket.id && !isEmergency) {
      const activeSpeaker = targetChannel.users[targetChannel.currentSpeaker] || { callsign: 'Unknown' };
      socket.emit('ptt_busy', {
        message: 'Channel is occupied by ' + activeSpeaker.callsign,
        occupiedBy: activeSpeaker
      });
      return;
    }

    targetChannel.currentSpeaker = socket.id;
    activeTransmissions.set(socket.id, {
      id: 'tx_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      channelId: targetChannel.id,
      user: currentUser,
      startTime: Date.now(),
      chunks: [],
      transcript: ''
    });

    // Broadcast to channel that someone is speaking
    io.to(targetChannel.id).emit('ptt_started', {
      user: currentUser,
      speakerId: socket.id,
      isEmergency: !!isEmergency
    });
  });

  // Real-time audio stream chunks
  socket.on('audio_stream', ({ channelId, chunk, user }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel || targetChannel.currentSpeaker !== socket.id) return;

    const tx = activeTransmissions.get(socket.id);
    if (tx && chunk) {
      tx.chunks.push(chunk);
    }

    // Stream chunk directly to other peers on the channel
    socket.to(targetChannel.id).emit('audio_chunk', {
      speakerId: socket.id,
      user: currentUser,
      chunk: chunk
    });
  });

  // Live real-time transcription broadcast
  socket.on('live_transcript', ({ channelId, text, isFinal }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    const tx = activeTransmissions.get(socket.id);
    if (tx) {
      tx.transcript = text;
    }

    socket.to(targetChannel.id).emit('incoming_transcript', {
      speakerId: socket.id,
      user: currentUser,
      text: text,
      isFinal: isFinal
    });
  });

  // PTT Stop / Transmission Finished
  socket.on('ptt_stop', ({ channelId, fullAudio, transcript, duration }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    if (targetChannel.currentSpeaker === socket.id) {
      targetChannel.currentSpeaker = null;
    }

    const tx = activeTransmissions.get(socket.id);
    let transmissionRecord = null;

    if (tx || fullAudio) {
      const finalDuration = duration || (tx ? ((Date.now() - tx.startTime) / 1000).toFixed(1) : 0);
      transmissionRecord = {
        id: tx ? tx.id : 'tx_' + Date.now(),
        user: currentUser,
        audioData: fullAudio || (tx && tx.chunks.length > 0 ? tx.chunks : null),
        transcript: transcript || (tx ? tx.transcript : '') || '(Voice transmission)',
        duration: finalDuration,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        date: new Date().toISOString()
      };

      // Save to channel history
      targetChannel.history.push(transmissionRecord);
      if (targetChannel.history.length > 50) {
        targetChannel.history.shift();
      }

      activeTransmissions.delete(socket.id);
    }

    // Broadcast that transmission stopped + send final record for history
    io.to(targetChannel.id).emit('ptt_ended', {
      speakerId: socket.id,
      user: currentUser,
      transmission: transmissionRecord
    });
  });

  // Emergency SOS Broadcast
  socket.on('emergency_sos', ({ channelId, active }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    io.to(targetChannel.id).emit('sos_broadcast', {
      user: currentUser,
      active: active,
      timestamp: new Date().toLocaleTimeString()
    });
  });

  // Quick Tactical Message & 10-Codes
  socket.on('tactical_message', ({ channelId, code, text }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    const msg = {
      id: 'msg_' + Date.now(),
      user: currentUser,
      code: code || null,
      text: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    io.to(targetChannel.id).emit('incoming_message', msg);
  });

  // Broadcast Channel Multi-Person Relay
  socket.on('broadcast_channel', (data) => {
    if (data && data.room) {
      socket.to(data.room).emit('channel_message', data);
    }
  });

  // Sound Effect Broadcast (Siren, Alert Pip, Morse)
  socket.on('broadcast_alert', ({ channelId, alertType }) => {
    const targetChannel = channels[channelId || currentChannelId];
    if (!targetChannel) return;

    socket.to(targetChannel.id).emit('incoming_alert', {
      user: currentUser,
      alertType: alertType
    });
  });

  // Disconnect
  socket.on('disconnect', () => {
    if (activeTransmissions.has(socket.id)) {
      activeTransmissions.delete(socket.id);
    }

    if (currentChannelId && channels[currentChannelId]) {
      delete channels[currentChannelId].users[socket.id];
      if (channels[currentChannelId].currentSpeaker === socket.id) {
        channels[currentChannelId].currentSpeaker = null;
        io.to(currentChannelId).emit('ptt_ended', {
          speakerId: socket.id,
          user: currentUser,
          transmission: null
        });
      }

      io.to(currentChannelId).emit('user_left', {
        userId: socket.id,
        user: currentUser,
        users: Object.values(channels[currentChannelId].users)
      });
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`TACTICAL ZELLO-PRO WALKIE-TALKIE SERVER INITIALIZED`);
  console.log(`Local Access:   http://localhost:${PORT}`);
  console.log(`Network Access: http://${localIp}:${PORT}`);
  console.log(`====================================================`);
});
