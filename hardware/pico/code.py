"""Heimdall bench trigger for Raspberry Pi Pico H.

GP1 and GND connect to a normally-open momentary button. The board sends one
F13 key-down while held and one key-up when released. It never records audio.
"""

import time

import board
import digitalio
import usb_hid
from adafruit_hid.keyboard import Keyboard
from adafruit_hid.keycode import Keycode


PIN = board.GP1
DEBOUNCE_SECONDS = 0.012
MAX_HOLD_SECONDS = 30.0
KEY = Keycode.F13

button = digitalio.DigitalInOut(PIN)
button.direction = digitalio.Direction.INPUT
button.pull = digitalio.Pull.UP
keyboard = Keyboard(usb_hid.devices)


def is_pressed():
    return not button.value


stable_pressed = is_pressed()
candidate_pressed = stable_pressed
candidate_since = time.monotonic()
key_is_down = False
blocked_until_release = stable_pressed
pressed_since = 0.0

if stable_pressed:
    print("Heimdall F13 ready; release the button before starting.")
else:
    print("Heimdall F13 ready; hold GP1 button to send F13.")

while True:
    now = time.monotonic()
    raw_pressed = is_pressed()

    if raw_pressed != candidate_pressed:
        candidate_pressed = raw_pressed
        candidate_since = now
    elif candidate_pressed != stable_pressed and now - candidate_since >= DEBOUNCE_SECONDS:
        stable_pressed = candidate_pressed
        if stable_pressed:
            if not blocked_until_release:
                keyboard.press(KEY)
                key_is_down = True
                pressed_since = now
                print("F13 down")
        else:
            if key_is_down:
                keyboard.release(KEY)
                key_is_down = False
                print("F13 up")
            blocked_until_release = False

    if key_is_down and now - pressed_since >= MAX_HOLD_SECONDS:
        keyboard.release(KEY)
        key_is_down = False
        blocked_until_release = True
        print("F13 timeout release; release the button before another press")

    time.sleep(0.002)
