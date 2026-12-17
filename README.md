# DELTA Walkie Talkie

Browser-based push-to-talk room using a Python WebSocket relay. Hold the PTT button (or Spacebar) to send live audio; release it to stop.

## Audio and architecture

```text
Microphone -> browser AudioWorklet -> 16 kHz mono PCM signed 16-bit little-endian
           -> 20 ms frames (320 samples / 640 bytes) -> WebSocket room DELTA
           -> receiving browser AudioContext playback
```

The Python server serves `public/`, coordinates room presence and the one-speaker-at-a-time lock, and relays binary audio frames only to other clients in the same room. The old Node.js and Java launch options remain separate legacy paths.

## Run on a local network

1. Install Python 3.10 or later.
2. From this folder, install dependencies and start the relay:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python server.py
   ```

3. The server prints its LAN URL. Open that URL on the first device and on the second device connected to the same Wi-Fi.
4. On either device, choose **CONNECT DEVICE**. Enter the same room name on both devices and press **JOIN ROOM**; `DELTA` is selected by default. Share the displayed LAN link or scan its QR code to open the room on the second device.
5. Allow microphone access, then hold PTT on one device and speak. The other device should show RX and play the audio as it arrives.

Microphone access requires a secure browser context (`localhost` or HTTPS). Some mobile browsers block microphone access on a plain `http://<LAN-IP>` URL; use the HTTPS deployment/tunnel option below in that case. Permit the chosen port through the host firewall.

## Internet access

### Render deployment

1. Push this project to a GitHub repository.
2. In Render, create a **Blueprint** and select that repository. Render reads `render.yaml`, installs `requirements.txt`, and starts the Python WebSocket server.
3. Wait for the service to become live, then copy its `https://<service>.onrender.com` address.
4. On both devices, open that same HTTPS address, choose **CONNECT DEVICE**, and join the same room name. The app uses secure WebSockets (`wss://`) automatically, so devices do not need to share Wi-Fi.

The included blueprint uses Render's always-on Starter plan, which is paid. A free plan can be selected in Render for testing, but it may sleep while idle and cause a long first-connect delay. The server must stay online for remote PTT to work.

### Temporary tunnel

For a quick trial without deploying, start `python server.py` on a computer that stays online and run `ngrok http 3000`. Share ngrok's HTTPS URL with both devices. The computer and tunnel must remain running, and the tunnel URL may change.

Remote WebSocket traffic is relayed through the hosted Python server; audio is not peer-to-peer. Public relays can be reached by anyone who knows the URL and room name. Add authentication before using the relay for sensitive or large-scale deployments.

Public relays can be reached by anyone who knows the URL and room name. Add authentication and rate limits before using the relay for sensitive or large-scale deployments.

## Connection states and troubleshooting

- `CONNECTING` changes to `CONNECTED` when the WebSocket room is joined; `OFFLINE` triggers automatic reconnect attempts.
- `MIC: DENIED` or `MIC: ERROR`: allow microphone permission and use HTTPS or localhost.
- No audio: check both devices use `DELTA`, the sender is not muted, and only one person is transmitting.
- Server unavailable: start `python server.py`, confirm the URL/port and firewall, then reload the page.

Room names are case-insensitive. On a different network, share the deployed HTTPS or ngrok address instead of the LAN link, and enter the same room name on both devices.