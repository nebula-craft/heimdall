"""Exercise the actual CircuitPython entry point with simulated GPIO, USB and clock."""

import contextlib
import io
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

FIRMWARE = Path(__file__).resolve().parents[1] / "hardware" / "pico" / "code.py"


class PicoTest(unittest.TestCase):
    def simulate(self, samples, *, fault=None, start=0):
        # One sample per poll: True = closed switch, False = released, None = USB gone.
        states = iter(samples)
        runtime = SimpleNamespace()
        pin = SimpleNamespace()
        events = []
        now = start

        def sleep(seconds):
            nonlocal now
            now += round(seconds * 1000)
            read_next()

        def read_next():
            try:
                sample = next(states)
            except StopIteration:
                raise KeyboardInterrupt
            runtime.usb_connected = sample is not None
            pin.value = not sample

        def send(kind, key):
            self.assertEqual(key, 0x68)
            events.append((kind, now - start))
            if kind == fault:
                raise OSError("HID fault")

        keyboard = SimpleNamespace(
            press=lambda key: send("down", key),
            release=lambda key: send("up", key),
            release_all=lambda: events.append(("clear", now - start)),
        )

        def open_pin(gpio):
            self.assertEqual(gpio, 1)
            return contextlib.nullcontext(pin)

        modules = {
            "board": SimpleNamespace(GP1=1),
            "digitalio": SimpleNamespace(DigitalInOut=open_pin, Direction=SimpleNamespace(INPUT="in"),
                                         Pull=SimpleNamespace(UP="up")),
            "usb_hid": SimpleNamespace(devices=()),
            "adafruit_hid.keyboard": SimpleNamespace(Keyboard=lambda devices: keyboard),
            "adafruit_hid.keycode": SimpleNamespace(Keycode=SimpleNamespace(F13=0x68)),
            "supervisor": SimpleNamespace(runtime=runtime, ticks_ms=lambda: now % (1 << 29)),
            "time": SimpleNamespace(sleep=sleep),
        }
        read_next()
        output = io.StringIO()
        with patch.dict(sys.modules, modules), contextlib.redirect_stdout(output):
            with self.assertRaises(OSError if fault else KeyboardInterrupt):
                runpy.run_path(str(FIRMWARE), run_name="__main__")
        self.assertEqual((pin.direction, pin.pull), ("in", "up"))
        self.assertEqual(events[0], ("clear", 0))
        self.assertEqual(events[-1][0], "clear")  # Ctrl+C / exception exits neutral.
        return events[1:-1], output.getvalue().splitlines()

    def test_boot_held_and_bouncing_does_not_press(self):
        events, _ = self.simulate([False] * 3 + [True] * 20 + [False] * 6 + [True] * 20)
        self.assertEqual(events, [])

    def test_noisy_edges_and_tick_wrap(self):
        events, lines = self.simulate(
            [False] * 10 + [True] * 6 + [False] * 2 + [True] * 10
            + [False] * 6 + [True] * 2 + [False] * 10, start=(1 << 29) - 40
        )
        self.assertEqual(events, [("down", 48), ("up", 84)])
        self.assertEqual(lines[1:], ["F13 down", "F13 up"])

    def test_idle_then_short_long_and_rapid_presses(self):
        samples = [False] * 15_000
        for count, held, released in [(10, 80, 1000), (5, 2000, 1000), (20, 40, 40)]:
            samples += ([True] * (held // 2) + [False] * (released // 2)) * count
        events, _ = self.simulate(samples)
        self.assertEqual([kind for kind, _ in events], ["down", "up"] * 35)
        self.assertEqual([up - down for (_, down), (_, up) in zip(events[::2], events[1::2])],
                         [80] * 10 + [2000] * 5 + [40] * 20)

    def test_timeout_once_and_only_rearm_after_stable_release(self):
        events, lines = self.simulate(
            [False] * 10 + [True] * 31_000 + [False] * 5 + [True] * 5
            + [False] * 10 + [True] * 10 + [False] * 10, start=(1 << 29) - 1000
        )
        self.assertEqual(events, [("down", 32), ("up", 30032), ("down", 62072), ("up", 62092)])
        self.assertEqual(sum("timeout" in line for line in lines), 1)

    def test_disconnect_while_held_reconnect_held_then_rearm(self):
        events, _ = self.simulate(
            [False] * 10 + [True] * 10 + [None] * 2 + [True] * 20
            + [False] * 10 + [True] * 10 + [False] * 10
        )
        self.assertEqual(events, [("down", 32), ("clear", 140), ("down", 212), ("up", 232)])

    def test_interrupted_while_down_or_hid_raises(self):
        for fault in (None, "down", "up"):
            with self.subTest(fault=fault):
                samples = [False] * 10 + [True] * 10
                events, _ = self.simulate(samples + ([False] * 10 if fault else []), fault=fault)
                self.assertEqual(events, [("down", 32)] + ([("up", 52)] if fault == "up" else []))


if __name__ == "__main__":
    unittest.main()
