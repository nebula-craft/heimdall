"""Optional for Pico H. Ground GP2 at power-on to keep CIRCUITPY visible."""

import board
import digitalio
import storage

# GP1 can be held during the unplug test. Keep maintenance on a separate pin.
with digitalio.DigitalInOut(board.GP2) as maintenance:
    maintenance.switch_to_input(pull=digitalio.Pull.UP)
    if maintenance.value:
        storage.disable_usb_drive()
