/**
 * TACTICAL ZELLO-PRO CLIENT APPLICATION
 * Multi-Person PTT Engine: BroadcastChannel + PeerJS WebRTC + Socket.io
 * Connects 2 or more people in real-time across tabs, devices, or network!
 */

document.addEventListener('DOMContentLoaded', async () => {
  // Parse URL parameters for Room and Callsign
  const urlParams = new URLSearchParams(window.location.search);
  const savedRoom = localStorage.getItem('zello_room');
  const initialRoom = urlParams.get('room') || (savedRoom && savedRoom !== 'ALPHA-SQUAD' ? savedRoom : 'DELTA');
  const initialCallsign = urlParams.get('callsign') || localStorage.getItem('zello_callsign') || ('VIPER-' + Math.floor(10 + Math.random() * 89));

  // Audio DSP Engine
  const audio = new window.WalkieAudioEngine();

  // Application State
  const state = {
    room: initialRoom.toUpperCase(),
    user: {
      id: 'usr_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      callsign: initialCallsign.toUpperCase(),
      avatar: 'military',
      battery: Math.floor(Math.random() * 15) + 85,
      radarAngle: Math.floor(Math.random() * 360),
      radarDistance: Math.floor(Math.random() * 60) + 25
    },
    isPTTActive: false,
    pttHeld: false,
    isConnected: false,
    transmissionStartedAt: 0,
    isReceiving: false,
    currentSpeaker: null,
    speechRecognition: null,
    currentTranscript: '',
    operators: new Map(), // id -> { id, callsign, battery, lastSeen, isTransmitting }
    sosActive: false,
    currentLanguage: 'en-US'
  };

  // DOM Elements
  const displayRoomCode = document.getElementById('displayRoomCode');
  const btnChangeRoom = document.getElementById('btnChangeRoom');
  const btnShowDeviceLink = document.getElementById('btnShowDeviceLink');
  const topUnitCount = document.getElementById('topUnitCount');
  const btnOpenPartnerTab = document.getElementById('btnOpenPartnerTab');
  const btnCopyInvite = document.getElementById('btnCopyInvite');
  const btnMicPermission = document.getElementById('btnMicPermission');
  const micStatusIcon = document.getElementById('micStatusIcon');
  const micStatusText = document.getElementById('micStatusText');
  const connectionStatus = document.getElementById('connectionStatus');

  const pttButton = document.getElementById('pttButton');
  const ledTx = document.getElementById('ledTx');
  const ledRx = document.getElementById('ledRx');
  const ledSos = document.getElementById('ledSos');

  const oledCallsign = document.getElementById('oledCallsign');
  const oledBattery = document.getElementById('oledBattery');
  const oledTime = document.getElementById('oledTime');
  const oledChannelName = document.getElementById('oledChannelName');
  const oledFrequency = document.getElementById('oledFrequency');
  const oledStatusBadge = document.getElementById('oledStatusBadge');
  const oledSpeakerCallsign = document.getElementById('oledSpeakerCallsign');
  const oledCaptions = document.getElementById('oledCaptions');

  const oscilloscopeCanvas = document.getElementById('oscilloscopeCanvas');
  const canvasCtx = oscilloscopeCanvas.getContext('2d');

  const knobVolume = document.getElementById('knobVolume');
  const knobChannel = document.getElementById('knobChannel');

  const btnFilterToggle = document.getElementById('btnFilterToggle');
  const filterStatusLabel = document.getElementById('filterStatusLabel');
  const btnRogerToggle = document.getElementById('btnRogerToggle');
  const rogerStatusLabel = document.getElementById('rogerStatusLabel');
  const btnLoopbackToggle = document.getElementById('btnLoopbackToggle');
  const loopbackStatusLabel = document.getElementById('loopbackStatusLabel');
  const btnLanguageToggle = document.getElementById('btnLanguageToggle');
  const langStatusLabel = document.getElementById('langStatusLabel');
  const btnSosAlert = document.getElementById('btnSosAlert');

  const radarScreen = document.getElementById('radarScreen');
  const operatorsList = document.getElementById('operatorsList');
  const operatorCount = document.getElementById('operatorCount');

  const tacticalChatForm = document.getElementById('tacticalChatForm');
  const tacticalChatInput = document.getElementById('tacticalChatInput');
  const tacticalChatMessages = document.getElementById('tacticalChatMessages');

  const networkUrlDisplay = document.getElementById('networkUrlDisplay');
  const networkLinkLabel = document.getElementById('networkLinkLabel');
  const networkAccessNote = document.getElementById('networkAccessNote');
  const qrCodeImg = document.getElementById('qrCodeImg');
  const qrLoadingText = document.getElementById('qrLoadingText');
  const connectRoomName = document.getElementById('connectRoomName');
  const btnJoinRoom = document.getElementById('btnJoinRoom');
  const roomJoinStatus = document.getElementById('roomJoinStatus');
  const btnCopyDeviceLink = document.getElementById('btnCopyDeviceLink');
  let deviceInviteUrl = window.location.href;

  // Config Elements
  const cfgCallsign = document.getElementById('cfgCallsign');
  const cfgVoiceEffect = document.getElementById('cfgVoiceEffect');
  const cfgLanguage = document.getElementById('cfgLanguage');
  const cfgRogerStyle = document.getElementById('cfgRogerStyle');
  const cfgChannel = document.getElementById('cfgChannel');
  const cfgCustomChannel = document.getElementById('cfgCustomChannel');
  const btnJoinCustomChannel = document.getElementById('btnJoinCustomChannel');
  const btnSaveConfig = document.getElementById('btnSaveConfig');

  // Initialize UI Values
  displayRoomCode.textContent = state.room;
  oledChannelName.textContent = state.room;
  connectRoomName.value = state.room;
  oledCallsign.textContent = state.user.callsign;
  cfgCallsign.value = state.user.callsign;
  oledBattery.textContent = `BAT: ${state.user.battery}%`;

  // Update Clock
  function updateClock() {
    const now = new Date();
    oledTime.textContent = now.toTimeString().split(' ')[0];
  }
  setInterval(updateClock, 1000);
  updateClock();

  // ==========================================
  // MULTI-PERSON TRANSPORT NETWORK
  // ==========================================

  // Python WebSocket relay for cross-device room messaging and PCM audio.
  let socket = null;
  let reconnectTimer = null;
  function joinCurrentRoom() {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'join', room: state.room, user: state.user }));
    }
  }

  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    } catch (err) {
      if (connectionStatus) connectionStatus.textContent = 'OFFLINE';
      reconnectTimer = window.setTimeout(connectWebSocket, 2000);
      return;
    }
    socket.binaryType = 'arraybuffer';
    if (connectionStatus) connectionStatus.textContent = 'CONNECTING';

    socket.onopen = joinCurrentRoom;
    socket.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        if (state.isReceiving) audio.playPcmFrame(event.data);
        return;
      }

      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch (err) {
        return;
      }

      if (packet.type === 'joined') {
        state.isConnected = true;
        if (connectionStatus) {
          connectionStatus.textContent = 'CONNECTED';
          connectionStatus.classList.add('connected');
          connectionStatus.classList.remove('offline');
        }
        state.operators.clear();
        (packet.users || []).forEach((user) => {
          state.operators.set(user.id, { ...user, lastSeen: Date.now(), isTransmitting: false });
        });
        renderOperators();
      } else if (packet.type === 'message') {
        handleIncomingNetworkMessage(packet.message);
      } else if (packet.type === 'peer_joined') {
        const user = packet.user || {};
        handleIncomingNetworkMessage({
          type: 'PRESENCE_PING', room: packet.room, senderId: user.id,
          senderCallsign: user.callsign, battery: user.battery
        });
      } else if (packet.type === 'user_left') {
        handleRemoteUserLeft(packet);
      } else if (packet.type === 'ptt_busy') {
        const occupiedBy = packet.occupiedBy?.callsign || 'another operator';
        if (state.isPTTActive) stopPTT();
        oledStatusBadge.className = 'status-badge busy';
        oledStatusBadge.textContent = 'BUSY';
        oledCaptions.textContent = `[CHANNEL BUSY] Occupied by ${occupiedBy}.`;
      } else if (packet.type === 'error') {
        oledCaptions.textContent = `[SERVER ERROR] ${packet.message}`;
      }
    };

    socket.onclose = () => {
      state.isConnected = false;
      state.pttHeld = false;
      if (connectionStatus) {
        connectionStatus.textContent = 'OFFLINE';
        connectionStatus.classList.remove('connected');
        connectionStatus.classList.add('offline');
      }
      if (state.isPTTActive) stopPTT();
      oledCaptions.textContent = '[CONNECTION LOST] Reconnecting to room server...';
      reconnectTimer = window.setTimeout(connectWebSocket, 2000);
    };
    socket.onerror = () => {
      if (connectionStatus) connectionStatus.classList.add('offline');
    };
  }
  connectWebSocket();
  window.addEventListener('pointerdown', () => audio.init(), { once: true });

  // Broadcast to all connected units
  function broadcastNetwork(msg) {
    msg.room = state.room;
    msg.senderId = state.user.id;
    msg.senderCallsign = state.user.callsign;
    msg.timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // WebSocket room relay
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'broadcast', message: msg }));
      } catch (e) {}
    }
  }

  // Handle All Incoming Network Messages (from any transport)
  function handleIncomingNetworkMessage(msg) {
    if (!msg || msg.senderId === state.user.id || msg.room !== state.room) return;

    // Track active operator presence
    state.operators.set(msg.senderId, {
      id: msg.senderId,
      callsign: msg.senderCallsign || 'Operator',
      battery: msg.battery || 90,
      lastSeen: Date.now(),
      isTransmitting: msg.type === 'PTT_START'
    });
    renderOperators();

    switch (msg.type) {
      case 'PRESENCE_PING':
        break;

      case 'PTT_START':
        handleRemotePttStart(msg);
        break;

      case 'LIVE_TRANSCRIPT':
        if (state.isReceiving && state.currentSpeaker && state.currentSpeaker.id === msg.senderId) {
          oledCaptions.textContent = `[${msg.senderCallsign}] "${msg.text}"`;
        }
        break;

      case 'PTT_STOP':
        handleRemotePttStop(msg);
        break;

      case '10_CODE':
        audio.playAlert('ping');
        renderTacticalMessage({
          user: { callsign: msg.senderCallsign, id: msg.senderId },
          text: msg.text,
          timestamp: msg.timestamp
        });
        oledCaptions.textContent = `[COMMS] ${msg.senderCallsign}: ${msg.text}`;
        break;

      case 'SOS_ALERT':
        if (msg.active) {
          ledSos.classList.add('active');
          audio.playAlert('sos');
          oledCaptions.textContent = `🚨 [MAYDAY SOS] ${msg.senderCallsign} DECLARED EMERGENCY!`;
        } else {
          ledSos.classList.remove('active');
        }
        break;

      case 'ALERT_SOUND':
        if (msg.alertType === 'siren') audio.playAlert('sos');
        else if (msg.alertType === 'sonar') audio.playAlert('ping');
        else if (msg.alertType === 'roger') audio.playRogerBeep();
        else if (msg.alertType === 'squelch') audio.playSquelch('start');
        else if (msg.alertType === 'busy') audio.playAlert('busy');
        else if (msg.alertType === 'apollo') audio.playRogerBeep('nasa');
        break;
    }
  }

  // Remote Transmission Handlers
  function handleRemotePttStart(msg) {
    state.isReceiving = true;
    state.currentSpeaker = { id: msg.senderId, callsign: msg.senderCallsign };

    ledRx.classList.add('active');
    pttButton.classList.add('receiving');
    oledStatusBadge.className = 'status-badge rx';
    oledStatusBadge.textContent = 'RX';
    oledSpeakerCallsign.textContent = msg.senderCallsign;
    oledCaptions.textContent = `[RX COMMS] ${msg.senderCallsign} is transmitting...`;

    audio.playSquelch('start');
  }

  function handleRemotePttStop(msg) {
    state.isReceiving = false;
    state.currentSpeaker = null;

    ledRx.classList.remove('active');
    pttButton.classList.remove('receiving');
    oledStatusBadge.className = 'status-badge';
    oledStatusBadge.textContent = 'STANDBY';
    oledSpeakerCallsign.textContent = 'READY';

    audio.stopPcmPlayback();
    audio.playSquelch('tail');
    setTimeout(() => audio.playRogerBeep(), 70);
  }

  function handleRemoteUserLeft(packet) {
    if (packet.room !== state.room) return;
    const userId = packet.userId || (packet.user && packet.user.id);
    if (!userId) return;
    state.operators.delete(userId);
    if (state.currentSpeaker && state.currentSpeaker.id === userId) {
      handleRemotePttStop({ senderId: userId, senderCallsign: packet.user?.callsign });
    }
    renderOperators();
  }

  // Periodic Heartbeat Presence to discover connected operators
  setInterval(() => {
    broadcastNetwork({
      type: 'PRESENCE_PING',
      battery: state.user.battery
    });

    // Prune stale operators (not seen in 5s)
    const now = Date.now();
    for (const [id, op] of state.operators.entries()) {
      if (now - op.lastSeen > 5000) {
        state.operators.delete(id);
      }
    }
    renderOperators();
  }, 1500);

  // Render Connected Operators List & Header Count
  function renderOperators() {
    const list = Array.from(state.operators.values());
    const totalUnits = list.length + 1; // including self

    topUnitCount.textContent = `${totalUnits} ONLINE`;
    operatorCount.textContent = totalUnits;

    // Remove existing blips except self
    const blips = radarScreen.querySelectorAll('.radar-blip:not(.self)');
    blips.forEach(b => b.remove());
    operatorsList.innerHTML = '';

    // Add Self
    const selfBadge = document.createElement('div');
    selfBadge.className = 'operator-badge';
    selfBadge.innerHTML = `
      <div class="operator-info">
        <div class="operator-status-dot" style="background: #58a6ff;"></div>
        <strong>${state.user.callsign}</strong> <span style="color: #58a6ff; font-size: 11px;">(YOU)</span>
      </div>
      <div style="font-family: var(--font-mono); font-size: 10px; color: #7d8590;">
        BAT: ${state.user.battery}% | CH: ${state.room}
      </div>
    `;
    operatorsList.appendChild(selfBadge);

    // Add Remote Operators
    list.forEach(op => {
      const opBadge = document.createElement('div');
      opBadge.className = 'operator-badge';
      opBadge.innerHTML = `
        <div class="operator-info">
          <div class="operator-status-dot" style="background: ${op.isTransmitting ? '#ff2a2a' : '#00ff66'}; ${op.isTransmitting ? 'box-shadow: 0 0 10px #ff2a2a;' : ''}"></div>
          <strong>${op.callsign}</strong> ${op.isTransmitting ? '<span style="color: #ff2a2a; font-size: 10px;">[TX 🎙]</span>' : ''}
        </div>
        <div style="font-family: var(--font-mono); font-size: 10px; color: #7d8590;">
          BAT: ${op.battery || 90}% | RSSI: -54dBm
        </div>
      `;
      operatorsList.appendChild(opBadge);

      // Radar blip
      const angle = ((op.id.charCodeAt(op.id.length - 1) * 37) % 360) * Math.PI / 180;
      const dist = 30 + ((op.id.charCodeAt(op.id.length - 2) * 19) % 80);
      const posX = 130 + Math.cos(angle) * dist;
      const posY = 130 + Math.sin(angle) * dist;

      const blip = document.createElement('div');
      blip.className = 'radar-blip' + (op.isTransmitting ? ' transmitting' : '');
      blip.style.left = `${posX}px`;
      blip.style.top = `${posY}px`;
      blip.title = `${op.callsign} (${dist.toFixed(0)}m)`;
      radarScreen.appendChild(blip);
    });
  }
  renderOperators();

  // ==========================================
  // MULTI-PERSON HUB BUTTON ACTIONS
  // ==========================================

  btnShowDeviceLink.addEventListener('click', () => {
    const networkTabButton = document.querySelector('.hud-tab-btn[data-tab="tab-network"]');
    if (networkTabButton) networkTabButton.click();
    document.getElementById('tab-network').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // 1. Open 2nd Operator Tab for Instant 2-Person Walkie-Talkie Testing
  btnOpenPartnerTab.addEventListener('click', () => {
    let partnerCallsign = 'GHOST-2';
    if (state.user.callsign.includes('GHOST')) partnerCallsign = 'ECHO-3';
    else if (state.user.callsign.includes('ECHO')) partnerCallsign = 'VIPER-1';

    const url = new URL(window.location.href);
    url.searchParams.set('room', state.room);
    url.searchParams.set('callsign', partnerCallsign);

    window.open(url.toString(), '_blank');
    oledCaptions.textContent = `[PARTNER CREATED] Opened ${partnerCallsign} in second window!`;
  });

  // 2. Copy Invite Link
  async function copyRoomInvite(button) {
    deviceInviteUrl = await buildRoomInviteUrl();
    try {
      await navigator.clipboard.writeText(deviceInviteUrl);
      button.textContent = 'COPIED';
      window.setTimeout(() => {
        button.textContent = button === btnCopyInvite ? '🔗 COPY INVITE LINK' : 'COPY ROOM LINK';
      }, 1800);
      oledCaptions.textContent = `[LINK COPIED] Share room ${state.room} with the other device.`;
    } catch (e) {
      prompt(`Copy this link to join room ${state.room}:`, deviceInviteUrl);
    }
  }

  btnCopyInvite.addEventListener('click', () => copyRoomInvite(btnCopyInvite));
  btnCopyDeviceLink.addEventListener('click', () => copyRoomInvite(btnCopyDeviceLink));

  btnJoinRoom.addEventListener('click', () => {
    const roomName = connectRoomName.value.trim().toUpperCase();
    if (!roomName) {
      roomJoinStatus.textContent = 'Enter a room name first.';
      connectRoomName.focus();
      return;
    }
    switchRoom(roomName);
    roomJoinStatus.textContent = `Joined ${roomName}. Enter this same name on the other device.`;
  });
  connectRoomName.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') btnJoinRoom.click();
  });

  // 3. Change Room / Squad Code
  btnChangeRoom.addEventListener('click', () => {
    const newRoom = prompt('Enter Squad Frequency / Room Code:', state.room);
    if (newRoom && newRoom.trim()) {
      switchRoom(newRoom.trim().toUpperCase());
    }
  });

  function switchRoom(newRoom) {
    state.room = newRoom;
    connectRoomName.value = newRoom;
    localStorage.setItem('zello_room', newRoom);
    displayRoomCode.textContent = newRoom;
    oledChannelName.textContent = newRoom;
    loadNetworkInfo();

    joinCurrentRoom();

    state.operators.clear();
    renderOperators();
    audio.playMicClick();
    oledCaptions.textContent = `[ROOM SWITCHED] Frequency locked to: ${newRoom}`;
  }

  // 4. Microphone Permission Request Button
  function showMicFailure(err) {
    const message = String(err && err.message || 'Allow microphone access in browser settings.');
    const httpsRequired = window.isSecureContext === false || message.includes('HTTPS_REQUIRED');
    btnMicPermission.classList.remove('mic-active');
    micStatusIcon.textContent = '🔴';
    micStatusText.textContent = httpsRequired ? 'MIC: HTTPS REQUIRED' : 'MIC: DENIED';
    oledCaptions.textContent = httpsRequired
      ? '[HTTPS REQUIRED] Open the public HTTPS link from Render/ngrok, then allow microphone access.'
      : `[MIC ERROR] ${message}`;
    return httpsRequired;
  }

  btnMicPermission.addEventListener('click', async () => {
    try {
      await audio.requestMic();
      btnMicPermission.classList.add('mic-active');
      micStatusIcon.textContent = '🟢';
      micStatusText.textContent = 'MIC: ACTIVE';
      oledCaptions.textContent = '[MIC READY] Hardware microphone initialized!';
      audio.playMicClick();
    } catch (err) {
      showMicFailure(err);
    }
  });

  // ==========================================
  // WEB SPEECH API (3 LANGUAGES)
  // ==========================================

  function initSpeechRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      try {
        state.speechRecognition = new SpeechRecognition();
        state.speechRecognition.continuous = true;
        state.speechRecognition.interimResults = true;
        state.speechRecognition.lang = state.currentLanguage;

        state.speechRecognition.onresult = (event) => {
          let interimTranscript = '';
          let finalTranscript = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
              finalTranscript += event.results[i][0].transcript;
            } else {
              interimTranscript += event.results[i][0].transcript;
            }
          }

          const currentText = (finalTranscript || interimTranscript).trim();
          if (currentText) {
            state.currentTranscript = currentText;
            oledCaptions.textContent = `[TX-VOX] ${currentText}`;

            // Broadcast live subtitles to all units in the channel
            broadcastNetwork({
              type: 'LIVE_TRANSCRIPT',
              text: currentText
            });
          }
        };

        state.speechRecognition.onerror = () => {};
      } catch (err) {}
    }
  }
  initSpeechRecognition();

  // Language Cycling (English / Hindi / Spanish)
  const languages = [
    { code: 'en-US', label: 'EN (US)', name: 'English' },
    { code: 'hi-IN', label: 'HI (हिन्दी)', name: 'Hindi (हिन्दी)' },
    { code: 'es-ES', label: 'ES (ESP)', name: 'Spanish (Español)' }
  ];
  let langIndex = 0;

  function setLanguage(idx) {
    langIndex = idx % languages.length;
    const selected = languages[langIndex];
    state.currentLanguage = selected.code;
    if (state.speechRecognition) {
      state.speechRecognition.lang = selected.code;
    }
    if (langStatusLabel) langStatusLabel.textContent = selected.label;
    if (cfgLanguage) cfgLanguage.value = selected.code;
    oledCaptions.textContent = `[VOX LANGUAGE] Set to: ${selected.name}`;
    audio.playMicClick();
  }

  if (btnLanguageToggle) {
    btnLanguageToggle.addEventListener('click', () => {
      setLanguage(langIndex + 1);
    });
  }

  // ==========================================
  // PUSH-TO-TALK (PTT) USER INTERACTION
  // ==========================================

  async function startPTT() {
    if (state.isPTTActive) return;

    if (!state.isConnected || !socket || socket.readyState !== WebSocket.OPEN) {
      oledCaptions.textContent = '[SERVER OFFLINE] Connect to the room server before transmitting.';
      return;
    }

    // Check if channel is occupied by another unit
    if (state.isReceiving && state.currentSpeaker) {
      audio.playAlert('busy');
      oledCaptions.textContent = `[CHANNEL BUSY] Occupied by ${state.currentSpeaker.callsign}!`;
      return;
    }

    let serverPttStarted = false;
    try {
      await audio.init();
      await audio.requestMic();
      if (!state.pttHeld || !state.isConnected) return;
      btnMicPermission.classList.add('mic-active');
      micStatusIcon.textContent = '🟢';
      micStatusText.textContent = 'MIC: ACTIVE';
      state.currentTranscript = '';

      // UI Update
      pttButton.classList.add('transmitting');
      ledTx.classList.add('active');
      oledStatusBadge.className = 'status-badge tx';
      oledStatusBadge.textContent = 'TX';
      oledSpeakerCallsign.textContent = state.user.callsign;
      oledCaptions.textContent = '[TRANSMITTING] Speak now into walkie-talkie...';

      // Tactile haptic vibration
      if (navigator.vibrate) navigator.vibrate(40);

      // Broadcast PTT Start to all connected units
      broadcastNetwork({
        type: 'PTT_START'
      });
      serverPttStarted = true;
      state.isPTTActive = true;

      // Start audio transmission
      await audio.startTransmission();
      if (!state.pttHeld || !state.isConnected) {
        stopPTT();
        return;
      }

      // Start speech recognition
      if (state.speechRecognition) {
        try { state.speechRecognition.start(); } catch (e) {}
      }
    } catch (err) {
      console.error('PTT Error:', err);
      audio.stopTransmission();
      state.isPTTActive = false;
      state.pttHeld = false;
      pttButton.classList.remove('transmitting');
      ledTx.classList.remove('active');
      const httpsRequired = showMicFailure(err);
      oledStatusBadge.className = 'status-badge busy';
      oledStatusBadge.textContent = httpsRequired ? 'HTTPS' : 'MIC ERROR';
      if (serverPttStarted) broadcastNetwork({ type: 'PTT_STOP' });
    }
  }

  function stopPTT() {
    state.pttHeld = false;
    if (!state.isPTTActive) return;
    state.isPTTActive = false;

    pttButton.classList.remove('transmitting');
    ledTx.classList.remove('active');
    oledStatusBadge.className = 'status-badge';
    oledStatusBadge.textContent = 'STANDBY';
    oledSpeakerCallsign.textContent = 'READY';

    if (navigator.vibrate) navigator.vibrate(20);

    if (state.speechRecognition) {
      try { state.speechRecognition.stop(); } catch (e) {}
    }

    // Stop audio transmission
    audio.stopTransmission();
    broadcastNetwork({ type: 'PTT_STOP' });
  }

  // Stream fixed-size PCM frames live; no transmission audio is retained.
  audio.onPcmFrame = (frame) => {
    if (!state.isPTTActive || !socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(frame);
    } catch (err) {
      oledCaptions.textContent = '[TRANSMISSION ERROR] Audio frame could not be sent.';
    }
  };

  // Pointer / Touch / Mouse Events on PTT Button
  pttButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.pttHeld = true;
    startPTT();
  });

  window.addEventListener('pointerup', () => {
    if (state.pttHeld) stopPTT();
  });

  window.addEventListener('pointercancel', () => {
    if (state.pttHeld) stopPTT();
  });

  // Keyboard Spacebar PTT shortcut
  let isSpacebarDown = false;
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      if (activeTag !== 'input' && activeTag !== 'textarea') {
        e.preventDefault();
        if (!isSpacebarDown) {
          isSpacebarDown = true;
          state.pttHeld = true;
          startPTT();
        }
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      if (activeTag !== 'input' && activeTag !== 'textarea') {
        e.preventDefault();
        isSpacebarDown = false;
        stopPTT();
      }
    }
  });

  // ==========================================
  // HARDWARE TOGGLES & ROTARY CONTROLS
  // ==========================================

  const volumeLevels = [0.3, 0.6, 0.9, 1.0];
  let volIndex = 2;
  knobVolume.addEventListener('click', () => {
    volIndex = (volIndex + 1) % volumeLevels.length;
    const vol = volumeLevels[volIndex];
    audio.setVolume(vol);
    audio.playMicClick();
    oledCaptions.textContent = `[VOLUME] Set to ${Math.round(vol * 100)}%`;
    knobVolume.style.transform = `rotate(${(vol - 0.5) * 120}deg)`;
  });

  const channelPresets = ['DELTA', 'ALPHA-SQUAD', 'BRAVO-TAC', 'CHARLIE-RECON', 'SOS-EMERGENCY'];
  let chIndex = 0;
  knobChannel.addEventListener('click', () => {
    chIndex = (chIndex + 1) % channelPresets.length;
    switchRoom(channelPresets[chIndex]);
    knobChannel.style.transform = `rotate(${chIndex * 45}deg)`;
  });

  const filterModes = ['tactical', 'clean', 'deep', 'robot'];
  let filterIndex = 0;
  btnFilterToggle.addEventListener('click', () => {
    filterIndex = (filterIndex + 1) % filterModes.length;
    const mode = filterModes[filterIndex];
    audio.setVoiceEffect(mode);
    audio.playMicClick();
    filterStatusLabel.textContent = mode.toUpperCase();
    oledCaptions.textContent = `[DSP EFFECT] Switched to ${mode.toUpperCase()}`;
  });

  const rogerStyles = ['motorola', 'nasa', 'chirp', 'standard', 'off'];
  let rogerIndex = 0;
  btnRogerToggle.addEventListener('click', () => {
    rogerIndex = (rogerIndex + 1) % rogerStyles.length;
    const style = rogerStyles[rogerIndex];
    audio.rogerBeepStyle = style;
    audio.playMicClick();
    audio.playRogerBeep(style);
    rogerStatusLabel.textContent = style.toUpperCase();
    oledCaptions.textContent = `[ROGER BEEP] Selected: ${style.toUpperCase()}`;
  });

  btnLoopbackToggle.addEventListener('click', async () => {
    await audio.init();
    await audio.requestMic();
    const enabled = audio.toggleLoopback();
    btnLoopbackToggle.classList.toggle('active', enabled);
    loopbackStatusLabel.textContent = enabled ? 'ON' : 'OFF';
    oledCaptions.textContent = enabled ? '[MIC TEST ACTIVE] You can hear your radio voice.' : '[MIC TEST OFF]';
  });

  btnSosAlert.addEventListener('click', () => {
    state.sosActive = !state.sosActive;
    btnSosAlert.classList.toggle('active', state.sosActive);
    ledSos.classList.toggle('active', state.sosActive);

    broadcastNetwork({
      type: 'SOS_ALERT',
      active: state.sosActive
    });

    if (state.sosActive) {
      audio.playAlert('sos');
      oledCaptions.textContent = '🚨 [EMERGENCY SOS BROADCAST ACTIVE]';
    } else {
      oledCaptions.textContent = '[STANDBY] SOS Alert Cancelled.';
    }
  });

  // ==========================================
  // OSCILLOSCOPE CRT CANVAS VISUALIZER
  // ==========================================

  function drawOscilloscope() {
    requestAnimationFrame(drawOscilloscope);

    const width = oscilloscopeCanvas.width;
    const height = oscilloscopeCanvas.height;
    canvasCtx.fillStyle = 'rgba(4, 16, 8, 0.45)';
    canvasCtx.fillRect(0, 0, width, height);

    let timeData = null;
    if (state.isPTTActive || audio.loopbackEnabled) {
      timeData = audio.getByteTimeDomainData();
    }

    canvasCtx.lineWidth = 2;
    canvasCtx.strokeStyle = state.isPTTActive ? '#ff3b30' : (state.isReceiving ? '#00ff66' : '#00aa44');
    canvasCtx.shadowBlur = 8;
    canvasCtx.shadowColor = state.isPTTActive ? 'rgba(255, 59, 48, 0.8)' : 'rgba(0, 255, 102, 0.8)';

    canvasCtx.beginPath();

    if (timeData && (state.isPTTActive || audio.loopbackEnabled)) {
      const sliceWidth = width / timeData.length;
      let x = 0;
      for (let i = 0; i < timeData.length; i++) {
        const v = timeData[i] / 128.0;
        const y = (v * height) / 2;
        if (i === 0) canvasCtx.moveTo(x, y);
        else canvasCtx.lineTo(x, y);
        x += sliceWidth;
      }
    } else {
      const sliceWidth = 4;
      const points = Math.floor(width / sliceWidth);
      const time = Date.now() * 0.005;
      const amplitude = state.isReceiving ? 16 : 3;

      let x = 0;
      for (let i = 0; i < points; i++) {
        const y = (height / 2) + Math.sin(time + i * 0.2) * amplitude + (Math.random() - 0.5) * (state.isReceiving ? 4 : 1.5);
        if (i === 0) canvasCtx.moveTo(x, y);
        else canvasCtx.lineTo(x, y);
        x += sliceWidth;
      }
    }

    canvasCtx.stroke();
    canvasCtx.shadowBlur = 0;
  }
  drawOscilloscope();

  // ==========================================
  // HUD NAVIGATION TABS
  // ==========================================

  const tabButtons = document.querySelectorAll('.hud-tab-btn');
  const tabContents = document.querySelectorAll('.hud-tab-content');

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));

      btn.classList.add('active');
      const targetId = btn.getAttribute('data-tab');
      const targetContent = document.getElementById(targetId);
      if (targetContent) targetContent.classList.add('active');
    });
  });

  // ==========================================
  // ==========================================
  // 10-CODES & TACTICAL CHAT
  // ==========================================

  const codeButtons = document.querySelectorAll('.btn-10-code');
  codeButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-code');
      const msg = btn.getAttribute('data-msg');
      const fullText = `${code} // ${msg}`;

      broadcastNetwork({
        type: '10_CODE',
        code: code,
        text: fullText
      });

      renderTacticalMessage({
        user: state.user,
        text: fullText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
      audio.playMicClick();
    });
  });

  tacticalChatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = tacticalChatInput.value.trim();
    if (!text) return;

    broadcastNetwork({
      type: '10_CODE',
      code: 'MSG',
      text: text
    });

    renderTacticalMessage({
      user: state.user,
      text: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });

    tacticalChatInput.value = '';
    audio.playMicClick();
  });

  function renderTacticalMessage(msg) {
    const isSelf = msg.user && msg.user.id === state.user.id;
    const msgDiv = document.createElement('div');
    msgDiv.style.cssText = `
      background: #171d28;
      border: 1px solid #283344;
      border-radius: 6px;
      padding: 6px 10px;
      font-family: var(--font-mono);
      font-size: 11px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    `;

    msgDiv.innerHTML = `
      <div style="display: flex; justify-content: space-between; color: ${isSelf ? '#58a6ff' : '#00ff66'};">
        <strong>${msg.user ? msg.user.callsign : 'Unit'}</strong>
        <span style="color: #6e7681; font-size: 9px;">${msg.timestamp}</span>
      </div>
      <div style="color: #e6edf3;">${msg.text}</div>
    `;

    tacticalChatMessages.appendChild(msgDiv);
    tacticalChatMessages.scrollTop = tacticalChatMessages.scrollHeight;
  }

  // ==========================================
  // SOUNDBOARD SFX TRIGGERS
  // ==========================================

  const sfxTriggers = [
    { id: 'sndSiren', type: 'siren' },
    { id: 'sndSonar', type: 'sonar' },
    { id: 'sndRoger', type: 'roger' },
    { id: 'sndSquelch', type: 'squelch' },
    { id: 'sndBusy', type: 'busy' },
    { id: 'sndApollo', type: 'apollo' }
  ];

  sfxTriggers.forEach(({ id, type }) => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.addEventListener('click', () => {
        broadcastNetwork({
          type: 'ALERT_SOUND',
          alertType: type
        });

        if (type === 'siren') audio.playAlert('sos');
        else if (type === 'sonar') audio.playAlert('ping');
        else if (type === 'roger') audio.playRogerBeep();
        else if (type === 'squelch') audio.playSquelch('start');
        else if (type === 'busy') audio.playAlert('busy');
        else if (type === 'apollo') audio.playRogerBeep('nasa');
      });
    }
  });

  // ==========================================
  // MOBILE PAIRING & QR CODE
  // ==========================================

  async function buildRoomInviteUrl() {
    const url = new URL(window.location.href);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      try {
        const response = await fetch('/api/info', { cache: 'no-store' });
        if (response.ok) {
          const info = await response.json();
          if (info.localIp) url.hostname = info.localIp;
          if (info.port) url.port = String(info.port);
        }
      } catch (err) {
        console.warn('Could not load LAN address:', err);
      }
    }
    url.search = '';
    url.searchParams.set('room', state.room);
    url.searchParams.delete('callsign');
    return url.toString();
  }

  async function loadNetworkInfo() {
    deviceInviteUrl = await buildRoomInviteUrl();
    networkUrlDisplay.textContent = deviceInviteUrl;
    const localHosts = ['localhost', '127.0.0.1', '[::1]'];
    const isRemoteHttps = window.location.protocol === 'https:' && !localHosts.includes(window.location.hostname);
    networkLinkLabel.textContent = isRemoteHttps ? 'REMOTE INTERNET LINK' : 'LOCAL NETWORK LINK';
    networkLinkLabel.classList.toggle('remote-ready', isRemoteHttps);
    networkAccessNote.textContent = isRemoteHttps
      ? 'Remote access is ready. Open this HTTPS link on devices using any network.'
      : 'For remote access, deploy this server or start an HTTPS tunnel, then share its public URL.';

    const qrApiUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=4&data=${encodeURIComponent(deviceInviteUrl)}`;
    qrCodeImg.src = qrApiUrl;
    qrCodeImg.onload = () => {
      qrCodeImg.style.display = 'block';
      qrLoadingText.style.display = 'none';
    };
    qrCodeImg.onerror = () => {
      qrLoadingText.textContent = 'QR unavailable. Copy the room link above.';
      qrLoadingText.style.color = '#f85149';
    };
  }
  loadNetworkInfo().catch((err) => {
    networkUrlDisplay.textContent = 'Could not load device link';
    console.error('Invite link error:', err);
  });

  // ==========================================
  // CONFIG SAVE
  // ==========================================

  btnSaveConfig.addEventListener('click', () => {
    const newCallsign = cfgCallsign.value.trim().toUpperCase() || 'VIPER-1';
    state.user.callsign = newCallsign;
    localStorage.setItem('zello_callsign', newCallsign);
    oledCallsign.textContent = newCallsign;

    // Apply voice effect
    const effect = cfgVoiceEffect.value;
    audio.setVoiceEffect(effect);
    filterStatusLabel.textContent = effect.toUpperCase();

    // Apply language
    if (cfgLanguage) {
      const langVal = cfgLanguage.value;
      const foundIdx = languages.findIndex(l => l.code === langVal);
      if (foundIdx !== -1) setLanguage(foundIdx);
    }

    // Apply roger beep
    const roger = cfgRogerStyle.value;
    audio.rogerBeepStyle = roger;
    rogerStatusLabel.textContent = roger.toUpperCase();

    // Apply channel if changed
    const selChannel = cfgChannel.value;
    if (selChannel) {
      switchRoom(selChannel);
    }

    renderOperators();
    audio.playMicClick();
    oledCaptions.textContent = '[CONFIG SAVED] Profile & hardware updated.';
  });

  btnJoinCustomChannel.addEventListener('click', () => {
    const customCode = cfgCustomChannel.value.trim().toUpperCase();
    if (!customCode) return;
    switchRoom(customCode);
    cfgCustomChannel.value = '';
    audio.playMicClick();
  });

});
