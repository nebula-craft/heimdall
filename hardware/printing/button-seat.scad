// Heimdall: reversible seat for a rectangular, normally-open pushbutton.
// Units: mm. Local +Z faces the thumb, -Y is the open cable exit.
// F5 shows an example. Replace the example dimensions before F6/export.
// Assembly and fit checks: docs/3d-printing.md

/* [Output] */
mode = "fit";  // [fit, seat, desk]
measured = false;

/* [Stationary switch body, excluding the moving plunger] */
W = 8;      // across the exit
L = 8;      // along the exit
H = 5;      // usable stationary height from the bearing face
gap = 0.25; // per side, for seat and desk

/* [Central recess for leads on the bearing face] */
// Leave both at zero for a flat bottom and a side exit. For rear leads,
// allow for insulation AND the natural bend. Check both rails on the part.
channel = 0;  // total clear width
lift = 0;     // clear depth above the floor

/* [Print settings] */
wall = 1.35;
floor_thickness = 1.2;
rim = 2.4;   // above the bearing face, entirely below moving parts

/* [Hidden] */
gaps = [0.15, 0.25, 0.35];
eps = 0.02;

assert(measured || $preview, "Example only. Measure the switch and set measured=true before export.");
assert(mode == "fit" || mode == "seat" || mode == "desk", "Unknown mode");
assert(W > 0 && L > 0 && H > rim && rim > 0, "Check body dimensions and lower the rim if necessary");
assert(wall >= 1 && floor_thickness > 0, "Check the floor and wall thickness");
assert((channel == 0 && lift == 0) || (channel > 0 && lift > 0), "Specify both channel and lift or neither");

module rounded_plate(w, l, h, r) {
    linear_extrude(height=h)
        hull()
            for (x=[-w/2+r, w/2-r], y=[r, l-r])
                translate([x, y]) circle(r=r, $fn=32);
}

module seat(g) {
    x = W + 2*g; // cavity width
    y = L + g;   // only one end stop
    z = floor_thickness + lift;
    assert(g > 0, "Use a positive per-side gap");
    assert(channel == 0 || (W-channel)/2-g >= 1.8 - 1e-6,
           "Insufficient support for rear leads. Do not squeeze them.");
    difference() {
        rounded_plate(x + 2*wall, y + wall, z + rim, 1);
        // Open from the top and from the cable end. Keep the far wall.
        translate([-x/2, -eps, z]) cube([x, y+eps, rim+eps]);
        if (channel > 0)
            translate([-channel/2, -eps, floor_thickness])
                cube([channel, y+eps, lift+eps]);
    }
}

if (mode == "fit") {
    assert(len(gaps) == 3 && gaps[0] < gaps[1] && gaps[1] < gaps[2],
           "Use three increasing fit gaps.");
    // Mark left/centre/right on the bed before removal. Keep slicer layout.
    pitch = W + 2*max(gaps) + 2*wall + 5;
    for (i=[0:2]) translate([(i-1)*pitch, 0, 0]) seat(gaps[i]);
} else if (mode == "seat") {
    seat(gap);
} else {
    // Flat anti-slip pads and switch retention are added after printing.
    d = L + gap + wall;
    sw = W + 2*gap + 2*wall;
    base_length = max(32, d+12);
    translate([0, (d-base_length)/2, 0])
        rounded_plate(max(40, sw+12), base_length, 2, 3);
    translate([0, 0, 2-eps]) seat(gap);
}
