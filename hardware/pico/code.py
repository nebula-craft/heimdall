"""Heimdall Pico H: normally open button between GP1 and GND, HID F13 only."""

import time

import board
import digitalio
import supervisor
import usb_hid
from adafruit_hid.keyboard import Keyboard
from adafruit_hid.keycode import Keycode

DEBOUNCE_MS = 12
MAX_HOLD_MS = 30000
TICKS_MASK = (1 << 29) - 1  # supervisor.ticks_ms() wraps even during the first minute or so.


def synchronize(keyboard):
    # Send only neutral reports while the host is enumerating the keyboard.
    # These cannot release the previous device's key on all operating systems.
    for delay in (0, 0.1, 0.3, 0.6):
        if delay:
            time.sleep(delay)
        if not supervisor.runtime.usb_connected:
            return False
        try:
            keyboard.release_all()
        except OSError:
            print("F13 neutral report failed; waiting for USB")
            # No button processing until the final report succeeds.
            ready = False
        else:
            ready = True
    return ready


def poll(button, keyboard):
    # Boot, soft reload and USB re-enumeration must all see a stable release first.
    stable = True
    candidate = True
    changed_at = supervisor.ticks_ms()
    down_at = None
    print("Heimdall F13 ready after USB sync; release the button before starting.")

    while supervisor.runtime.usb_connected:
        now = supervisor.ticks_ms()
        pressed = not button.value
        if pressed != candidate:
            candidate = pressed
            changed_at = now
        elif stable != candidate and ((now - changed_at) & TICKS_MASK) >= DEBOUNCE_MS:
            stable = candidate
            if stable:
                keyboard.press(Keycode.F13)
                down_at = now
                print("F13 down")
            elif down_at is not None:
                keyboard.release(Keycode.F13)
                down_at = None
                print("F13 up")

        if down_at is not None and ((now - down_at) & TICKS_MASK) >= MAX_HOLD_MS:
            keyboard.release(Keycode.F13)
            down_at = None
            # stable stays pressed until a debounced release. No new down while held.
            print("F13 timeout release; release the button before another press")

        time.sleep(0.002)


with digitalio.DigitalInOut(board.GP1) as pin:
    pin.direction = digitalio.Direction.INPUT
    pin.pull = digitalio.Pull.UP
    while True:
        while not supervisor.runtime.usb_connected:
            time.sleep(0.05)
        hid = Keyboard(usb_hid.devices)
        if not synchronize(hid):
            continue
        try:
            poll(pin, hid)
        except OSError:
            if supervisor.runtime.usb_connected:
                raise
        finally:
            # Best effort on e.g. Ctrl+C. With no bus, only the host can drop a held key.
            if supervisor.runtime.usb_connected:
                hid.release_all()
