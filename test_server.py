import asyncio
import unittest

from aiohttp.test_utils import TestClient, TestServer

from server import create_app


class WalkieServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = TestClient(TestServer(create_app()))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def join(self, callsign, room="DELTA"):
        peer = await self.client.ws_connect("/ws")
        await peer.send_json({
            "type": "join",
            "room": room,
            "user": {"id": callsign.lower(), "callsign": callsign},
        })
        response = await peer.receive_json()
        self.assertEqual(response["type"], "joined")
        return peer

    async def test_serves_delta_ui(self):
        response = await self.client.get("/")
        self.assertEqual(response.status, 200)
        self.assertIn("DELTA", await response.text())

    async def test_relays_audio_and_enforces_room_speaker(self):
        sender = await self.join("ONE")
        receiver = await self.join("TWO")
        self.assertEqual((await sender.receive_json())["type"], "peer_joined")
        outsider = await self.join("THREE", "OTHER")

        await sender.send_json({"type": "broadcast", "message": {"type": "PTT_START"}})
        start = await receiver.receive_json()
        self.assertEqual(start["message"]["type"], "PTT_START")

        frame = bytes(640)
        await sender.send_bytes(frame)
        self.assertEqual((await receiver.receive()).data, frame)
        with self.assertRaises(asyncio.TimeoutError):
            await asyncio.wait_for(outsider.receive(), timeout=0.05)

        await receiver.send_json({"type": "broadcast", "message": {"type": "PTT_START"}})
        self.assertEqual((await receiver.receive_json())["type"], "ptt_busy")

        await sender.send_json({"type": "broadcast", "message": {"type": "PTT_STOP"}})
        stop = await receiver.receive_json()
        self.assertEqual(stop["message"]["type"], "PTT_STOP")

        await sender.close()
        await receiver.close()
        await outsider.close()

    async def test_leave_notifies_room_and_releases_active_speaker(self):
        sender = await self.join("ONE")
        receiver = await self.join("TWO")
        await sender.receive_json()

        await sender.send_json({"type": "broadcast", "message": {"type": "PTT_START"}})
        await receiver.receive_json()
        await sender.close()

        stopped = await receiver.receive_json()
        self.assertEqual(stopped["type"], "message")
        self.assertEqual(stopped["message"]["type"], "PTT_STOP")
        left = await receiver.receive_json()
        self.assertEqual(left["type"], "user_left")
        self.assertEqual(left["userId"], "one")

        next_sender = await self.join("THREE")
        await receiver.receive_json()
        await next_sender.send_json({"type": "broadcast", "message": {"type": "PTT_START"}})
        self.assertEqual((await receiver.receive_json())["message"]["type"], "PTT_START")
        await next_sender.close()
        await receiver.close()


if __name__ == "__main__":
    unittest.main()