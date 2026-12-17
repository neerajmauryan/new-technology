import json
import os
import socket
from pathlib import Path

from aiohttp import WSMsgType, web


ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"
PORT = int(os.environ.get("PORT", "3000"))
MAX_MESSAGE_SIZE = 512 * 1024
rooms = {}
active_speakers = {}
connections = {}


def get_local_ip():
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        probe.close()


def public_user(user):
    return {
        "id": str(user.get("id", ""))[:80],
        "callsign": str(user.get("callsign", "Operator"))[:40],
        "battery": user.get("battery", 100),
    }


async def send_json(peer, payload):
    if not peer.closed:
        try:
            await peer.send_json(payload)
        except (ConnectionError, RuntimeError):
            pass


async def relay_json(room, sender, payload):
    for peer in list(rooms.get(room, set())):
        if peer is not sender and not peer.closed:
            await send_json(peer, payload)


async def leave_room(peer):
    connection = connections.get(peer)
    if not connection:
        return

    room = connection["room"]
    user = connection["user"]
    if not room:
        return

    if active_speakers.get(room) is peer:
        active_speakers.pop(room, None)
        await relay_json(room, peer, {
            "type": "message",
            "message": {
                "type": "PTT_STOP",
                "room": room,
                "senderId": user["id"],
                "senderCallsign": user["callsign"],
                "transcript": "(Connection lost)",
            },
        })

    members = rooms.get(room)
    if members:
        members.discard(peer)
        if not members:
            rooms.pop(room, None)

    await relay_json(room, peer, {
        "type": "user_left",
        "room": room,
        "userId": user["id"],
        "user": user,
    })
    connection["room"] = None


async def websocket_handler(request):
    peer = web.WebSocketResponse(heartbeat=20, max_msg_size=MAX_MESSAGE_SIZE)
    await peer.prepare(request)
    connections[peer] = {"room": None, "user": public_user({})}

    try:
        async for message in peer:
            connection = connections[peer]
            room = connection["room"]

            if message.type == WSMsgType.BINARY:
                if room and active_speakers.get(room) is peer:
                    for target in list(rooms.get(room, set())):
                        if target is not peer and not target.closed:
                            try:
                                await target.send_bytes(message.data)
                            except (ConnectionError, RuntimeError):
                                continue
                continue

            if message.type != WSMsgType.TEXT:
                continue

            try:
                packet = json.loads(message.data)
            except json.JSONDecodeError:
                await send_json(peer, {"type": "error", "message": "Invalid JSON message."})
                continue

            if packet.get("type") == "join":
                next_room = str(packet.get("room", "DELTA")).strip().upper()[:64] or "DELTA"
                await leave_room(peer)
                user = public_user(packet.get("user") or {})
                connection.update({"room": next_room, "user": user})
                members = rooms.setdefault(next_room, set())
                existing_users = [
                    connections[member]["user"]
                    for member in members
                    if member in connections and not member.closed
                ]
                members.add(peer)
                await send_json(peer, {
                    "type": "joined",
                    "room": next_room,
                    "users": existing_users,
                    "audioFormat": "PCM_S16LE_MONO_16000",
                    "frameSamples": 320,
                })
                await relay_json(next_room, peer, {
                    "type": "peer_joined",
                    "room": next_room,
                    "user": user,
                })
                continue

            if not room:
                await send_json(peer, {"type": "error", "message": "Join a room before sending messages."})
                continue

            if packet.get("type") != "broadcast":
                continue

            outgoing = packet.get("message") or {}
            outgoing["room"] = room
            outgoing["senderId"] = connection["user"]["id"]
            outgoing["senderCallsign"] = connection["user"]["callsign"]

            if outgoing.get("type") == "PTT_START":
                current = active_speakers.get(room)
                if current and current is not peer and not current.closed:
                    await send_json(peer, {
                        "type": "ptt_busy",
                        "occupiedBy": connections[current]["user"],
                    })
                    continue
                active_speakers[room] = peer
            elif outgoing.get("type") == "PTT_STOP":
                if active_speakers.get(room) is peer:
                    active_speakers.pop(room, None)
                else:
                    continue

            await relay_json(room, peer, {"type": "message", "message": outgoing})
    finally:
        await leave_room(peer)
        connections.pop(peer, None)

    return peer


async def info_handler(_request):
    return web.json_response({
        "localIp": get_local_ip(),
        "port": PORT,
        "audioFormat": "PCM_S16LE_MONO_16000",
        "frameSamples": 320,
    })


async def static_handler(request):
    requested = request.match_info.get("path", "")
    target = (PUBLIC_DIR / requested).resolve()
    if target != PUBLIC_DIR and PUBLIC_DIR not in target.parents:
        raise web.HTTPNotFound()
    if target.is_dir():
        target = target / "index.html"
    if not target.is_file():
        raise web.HTTPNotFound()
    return web.FileResponse(target)


def create_app():
    app = web.Application(client_max_size=MAX_MESSAGE_SIZE)
    app.router.add_get("/ws", websocket_handler)
    app.router.add_get("/api/info", info_handler)
    app.router.add_get("/", static_handler)
    app.router.add_get("/{path:.*}", static_handler)
    return app


if __name__ == "__main__":
    print(f"DELTA walkie server: http://localhost:{PORT}")
    print(f"LAN access:          http://{get_local_ip()}:{PORT}")
    web.run_app(create_app(), host="0.0.0.0", port=PORT, print=None)