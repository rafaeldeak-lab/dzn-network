import * as T from "three";
import { weaponModels, type WeaponModel } from "@/lib/weapon-models";
import { foundry } from "./weapon-finish";

type Workshop = ReturnType<typeof foundry>;

// HD variants share the original Meshy PBR surfaces and their sockets. Only
// reshape a private copy: changing variants must never mutate the cached GLB.
export function sculptWeapon(master: T.Group, id: WeaponModel, tone: string) {
  const melee = Object.hasOwn(weaponModels.rescue, id);
  const bow = Object.hasOwn(weaponModels.quarantine, id);
  const heavy = Object.hasOwn(weaponModels.ashfall, id);
  const compact = id === "kestrel" || id === "wraith" || id === "widow";
  master.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return;
    const g = (obj.geometry = obj.geometry.clone());
    obj.userData.cachedGeometry = false;
    const p = g.getAttribute("position");
    const span = bow
      ? ({ osprey: 1.08, trident: 0.91, widow: 0.72, mantis: 1.18, kite: 1.03 } as const)[
          id as keyof typeof weaponModels.quarantine
        ]
      : 1;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      if (melee) {
        // Keep the wrapped grip and socket, taper the original head into the
        // forged core beneath the new cheeks. Raven keeps its scalloped edge.
        if (id !== "raven" && x < -0.16) {
          x = Math.max(x, -0.18);
          y = T.MathUtils.clamp(y, -0.029, 0.029);
          z = T.MathUtils.clamp(z, -0.022, 0.022);
        }
      } else if (bow) {
        z *= 1 + (span - 1) * T.MathUtils.smoothstep(Math.abs(z), 0.03, 0.25);
        if (id === "mantis" || id === "widow") y += Math.pow(Math.abs(z), 2) * (compact ? 1.6 : -0.89);
        if (id === "trident") x -= Math.abs(z) * 0.21;
      } else if (id === "sentinel" || id === "lancer") {
        if (x < -0.27) x += (-0.27 - x) * 0.68;
      } else if (id === "vortex" || id === "furnace") {
        if (x < -0.266) x += (-0.266 - x) * 0.76;
      }
      if (id === "harrier") {
        if (x < -.23) x = -.23+(x+.23)*.42;
        if (x > .22) x = .22+(x-.22)*.34;
      } else if (id === "hydra" && x < -.22) x = -.22+(x+.22)*.36;
      if (compact) {
        if (x > 0.236) x = 0.236 + (x - 0.236) * 0.32;
        if (x < -0.28 && !bow) x = -0.28 + (x + 0.28) * 0.49;
      }
      p.setXYZ(i, x, y, z);
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
  const shop = foundry(master, tone);
  if (id === "harrier" || id === "hydra" || id === "eclipse" || id === "kite") frontier(shop,id);
  else if (melee) tools(shop, id);
  else if (bow) bows(shop, id);
  else longarms(shop, id, heavy, compact);
  shop.finish();
}

function turbine({ drum, beam, rivet }: Workshop, x: number, y: number, r: number, z: number) {
  drum("carbon", x, y, r, z * 2);
  drum("blue", x, y, r * 1.045, z * 1.3);
  for (let i = 0; i < 18; i++) {
    const a = (i * Math.PI) / 9;
    beam("carbon", x + Math.cos(a) * r, y + Math.sin(a) * r, 10, r * 0.17, z * 1.4, 0, a);
  }
  for (const s of [-1, 1]) drum("copper", x, y, r * 1.02, 5, s * z * 0.8);

  for (const side of [-1, 1]) {
    drum("steel", x, y, r * 0.91, 5, side * z);
    drum("carbon", x, y, r * 0.8, 5, side * (z + 2));
    drum("paint", x, y, r * 0.62, 5, side * (z + 4));
    drum("light", x, y, r * 0.495, 5, side * (z + 5));
    drum("blue", x, y, r * 0.47, 5, side * (z + 6), 32);
    drum("silver", x, y, r * 0.304, 6, side * (z + 7), 10);
    drum("carbon", x, y, r * 0.23, 6, side * (z + 8), 8);
    drum("copper", x, y, r * 0.165, 6, side * (z + 9), 12);
    drum("carbon", x, y, r * 0.139, 6, side * (z + 10));
    for (let k = -1; k <= 1; k++) beam("light", x + k * r * 0.065, y, 1.6, r * 0.146, 2, side * (z + 13), -0.35);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      beam("steel", x + Math.cos(a) * r * 0.38, y + Math.sin(a) * r * 0.38, r * 0.13, 4, 4, side * (z + 8), a - 0.4);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      beam(
        "carbon",
        x + Math.cos(a) * r * 0.7,
        y + Math.sin(a) * r * 0.7,
        r * 0.174,
        r * 0.1,
        3,
        side * (z + 5),
        a + 0.52,
      );
    }
  }
  for (let i = 0; i < 6; i++)
    rivet(x + Math.cos((i * Math.PI) / 3) * r * 0.85, y + Math.sin((i * Math.PI) / 3) * r * 0.85, z + 3, 2.1);
}

function longarms(shop: Workshop, id: WeaponModel, heavy: boolean, compact: boolean) {
  const { plate, beam, collar, rivet, line, mark } = shop;
  const y = heavy ? 97 : 56,
    x = heavy ? -50 : 45;
  const coil = id === "vortex" || id === "lancer";
  const rotary = id === "bison" || id === "vortex";
  const long = id === "sentinel" || id === "lancer";
  const cold = id === "tundra" || id === "wraith";
  const cap = compact ? 318 : 483;
  // Rear cheek plate, heel clamps and individually faced fasteners.
  if (compact) {
    plate("blue", 65, [182, 24, 251, 66, 315, 64, 329, 55, 329, -94, 310, -115, 272, -90, 254, -33, 214, -17]);
    beam("wrap", 321, -25, 18, 173, 70);
    for (const side of [-1, 1]) {
      plate("carbon", 4, [229, 27, 251, 48, 302, 48, 303, -73, 272, -68, 272, -4], side * 34);
      for (let i = 0; i < 4; i++) beam("steel", 286, -44 + i * 18, 19, 7, 4, side * 36, 0.19);
      beam("paint", 278, 24, 43, 7, 4, side * 36);
    }
    rivet(257, 38, 36);
    rivet(283, -69, 36);

    for (let i = 0; i < 7; i++) beam("carbon", 329, 34 - i * 19, 7, 10, 72);
  } else if (!cold) {
    beam("carbon", 395, heavy ? 36 : 48, 162, 38, 62, 0, 0.025);
    beam("paint", 397, heavy ? 48 : 60, 144, 16, 59);
    for (const side of [-1, 1]) {
      beam("steel", 391, heavy ? 33 : 45, 119, 10, 3, side * 32);
      for (let i = 0; i < 4; i++) beam("carbon", 363 + i * 21, heavy ? 33 : 45, 13, 5, 3, side * 34);
    }
    rivet(442, heavy ? 33 : 45, 34, 3);
  }
  if (!compact)
    for (let i = 0; i < (cold ? 6 : 2); i++) {
      const a = cap - 41 - i * 13;
      const h = heavy ? 146 - i * 4 : 125 - i * 3;
      beam(i === 1 ? "copper" : "wrap", a, heavy ? -36 : -19, 12, h, 71, 0, -0.09);
    }
  if (id !== "sentinel" && !cold) {
    // Sculpted rear grip under the original guard.
    const start = heavy ? 149 : 211;
    plate("carbon", 51, [
      start - 16,
      11,
      start + 27,
      13,
      start + 75,
      -97,
      start + 65,
      -122,
      start + 12,
      -122,
      start + 16,
      -95,
      start - 4,
      -37,
    ]);
    for (let i = 0; i < 7; i++) beam(i === 6 ? "paint" : "wrap", start + 23 + i * 3, -55 - i * 10, 47, 7, 54, 0, -0.2);
    rivet(start + 29, -66, 28);
  }
  if (rotary) {
    beam("blue", x - 82, y - 62, 84, 58, 70);
    for (let i = 0; i < 5; i++) beam("carbon", x - 110 + i * 14, y - 48, 7, 17, 73, 0, 0.21);
    rivet(x - 119, y - 43, 36, 3);
    turbine(shop, x - 82, y - 141, 86, 56);
    collar("carbon", -241, y, heavy ? 48 : 38, 50);
    for (let i = 0; i < 4; i++) collar(i % 2 ? "steel" : "copper", -259 + i * 12, y, heavy ? 55 : 45, 8);
  } else if (!long) {
    const a = x - 53;
    plate("carbon", 48, [
      a - 47,
      y - 22,
      a + 33,
      y - 18,
      a + 26,
      y - 82,
      a + 8,
      y - 158,
      a - 68,
      y - 150,
      a - 53,
      y - 90,
    ]);
    beam("steel", a - 26, y - 154, 81, 12, 53, 0, -0.1);
    beam("blue", a - 9, y - 61, 87, 13, 56, 0, -0.1);
    rivet(a - 42, y - 58, 29, 3);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) beam("blue", a - 36 + i * 18, y - 107, 10, 68, 4, side * 24, -0.2);
      beam("copper", a + 11, y - 83, 6, 28, 4, side * 25, -0.2);
    }
    if (cold)
      for (const side of [-1, 1])
        line("wrap", 6, [
          [-280, y - 31, side * 19],
          [-189, y - 147, side * 35],
          [76, y - 193, side * 44],
          [cap - 52, -67, side * 23],
        ]);
  }
  if (long) {
    if (id === "sentinel") {
      collar("carbon", -426, y, 21, 181);
      collar("steel", -500, y, 29, 73);
      for (let i = 0; i < 4; i++) collar(i === 3 ? "copper" : "blue", -529 + i * 14, y, 30, 6);
      for (const side of [-1, 1]) {
        line("blue", 8, [
          [-229, 39, side * 20],
          [-249, -5, side * 40],
          [-296, -129, side * 97],
        ]);
        line("silver", 5, [
          [-296, -126, side * 97],
          [-311, -159, side * 113],
        ]);
        beam("wrap", -313, -162, 34, 14, 24, side * 113, -0.07);
      }
    } else {
      for (const s of [-1, 1]) {
        beam("blue", -430, y + s * 29, 256, 20, 64);
        beam("silver", -456, y + s * 39, 154, 5, 66);
      }
    }
  }
  if (coil) {
    const a = id === "vortex" ? -410 : -447;
    collar("carbon", a, y, 29, 212);
    collar("paint", a, y, 36, 184);
    for (let i = 0; i < 7; i++) {
      const u = a - 84 + i * 27;
      collar("steel", u, y, 43, 17);
      collar("carbon", u, y, 44, 11);
      collar("light", u + 12, y, 37, 3);
    }
    for (const side of [-1, 1]) {
      line("copper", 4, [
        [a - 99, y + 4, side * 25],
        [a - 72, y + 34, side * 45],
        [-292, y + 34, side * 45],
        [-248, y + 8, side * 19],
      ]);
    }
    collar("blue", a - 111, y, 36, 25);
    for (const s of [-1, 1]) beam("blue", a - 6, y - 22, 204, 11, 8, s * 40);
    collar("carbon", a - 125, y, 25, 5);
    collar("light", a - 128, y, 13, 1);
  } else if (id === "furnace") {
    for (const s of [-1, 1]) {
      collar("carbon", -407, y + s * 31, 29, 203);
      for (const dx of [-496, -445, -334]) {
        collar("steel", dx, y + s * 31, 32, 22);
        collar("copper", dx + 4, y + s * 31, 33, 4);
      }
      collar("silver", -509, y + s * 31, 25, 4);
      collar("carbon", -512, y + s * 31, 20, 4);
      collar("paint", -515, y + s * 31, 11, 3);
    }
    beam("blue", -284, y, 73, 138, 76);
    for (let k = 0; k < 6; k++) beam("carbon", -284, y + 45 - k * 18, 44, 10, 78, 0, 0.13);
    rivet(-309, y - 55, 39);
    rivet(-259, y + 55, 39);
    for (const side of [-1, 1]) {
      for (let j = 0; j < 3; j++) beam(j === 0 ? "light" : "blue", -382, y + 31 - 31 * j, 66, 6, 4, side * 29);
    }
    for (const side of [-1, 1])
      line("copper", 6, [
        [-431, y - 51, side * 21],
        [-384, -54, side * 49],
        [-252, -60, side * 51],
        [-199, 55, side * 32],
      ]);
  } else if (!long) {
    const a = compact ? -376 : -482;
    collar("blue", a, y, heavy ? 53 : 26, compact ? 109 : 73);
    for (let i = 0; i < 5; i++) collar(i === 2 ? "copper" : "carbon", a - 29 + i * 13, y, heavy ? 55 : 28, 6);
    if (compact) {
      beam("blue", -268, y - 59, 50, 87, 46);
      for (let i = 0; i < 7; i++) beam("wrap", -267, y - 86 - i * 10, 48, 8, 51, 0, -0.13);
    }
  }
  // Chamfered side covers keep the painted stock, sight bed and handguard exposed.
  const depth = heavy ? 36 : 31;
  for (const s of [-1, 1]) {
    plate(
      "blue",
      5,
      [x - 89, y + 20, x + 63, y + 20, x + 86, y + 5, x + 74, y - 26, x - 48, y - 41, x - 89, y - 28],
      s * depth,
    );
    beam("carbon", x - 3, y - 5, 131, 31, 4, s * (depth + 3));
    beam("paint", x - 12, y - 26, 93, 5, 3, s * (depth + 4), 0.098);
    for (let i = 0; i < 3; i++)
      beam(i === 2 ? "light" : "copper", x + 35 + i * 9, y - 2, 4, 14, 2, s * (depth + 6), 0.32);
    beam("blue", -183, y + 1, 102, 26, 5, s * 25);
    for (let i = 0; i < 6; i++) beam("carbon", -223 + i * 16, y + 1, 8, 18, 4, s * 28, 0.26);
  }
  mark(id, x - 18, y - 4, depth + 5.4, 86);
  rivet(x - 78, y + 7, depth + 3);
  rivet(x + 69, y - 7, depth + 3);
}

function bows(shop: Workshop, id: WeaponModel) {
  const { plate, beam, drum, rivet, line, mark } = shop;
  const split = id === "trident",
    compact = id === "widow",
    hooked = id === "mantis";
  const x = split ? -405 : compact ? -287 : -334;
  const span = split ? 251 : compact ? 196 : hooked ? 326 : 294;
  const drop = compact ? 74 : hooked ? -78 : 0;
  const tip = split ? 61 : hooked ? -37 : 14;
  for (const sign of [-1, 1]) {
    const edge = span * sign;
    const deck = sign * 39;
    line("blue", 14, [
      [-401, 25, sign * 15],
      [-418, 32, edge * 0.45],
      [x - 35, 19 + drop * 0.8, edge * 0.88],
      [x, drop + tip, edge],
    ]);
    line("copper", 4, [
      [-385, 39, sign * 31],
      [-400, 51, edge * 0.45],
      [x - 19, 34 + drop * 0.8, edge * 0.88],
      [x, drop + tip, edge],
    ]);
    line("carbon", 3, [
      [x, drop + tip, edge],
      [132, 54, 0],
    ]);
    if (hooked || split) {
      line("steel", 8, [
        [-398, 29, sign * 25],
        [-455, -24, edge * 0.62],
        [x - 106, drop - 52, edge * 0.85],
        [x, drop + tip, edge],
      ]);
      line("paint", 5, [
        [-398, 33, sign * 25],
        [-455, -18, edge * 0.62],
        [x - 106, drop - 46, edge * 0.85],
        [x, drop + tip, edge],
      ]);
    }
    const radius = compact ? 28 : 43;
    drum("carbon", x, drop + tip, radius, 23, edge);
    drum("steel", x, drop + tip, radius * 0.86, 28, edge);
    drum("blue", x, drop + tip, radius * 0.74, 32, edge);
    drum("copper", x, drop + tip, radius * 0.49, 36, edge, 8);
    drum("carbon", x, drop + tip, radius * 0.32, 38, edge, 8);
    drum("light", x, drop + tip, radius * 0.18, 40, edge);
    plate("blue", 9, [-128, 43, -94, 52, 13, 45, 65, 25, 51, -18, -114, -5], deck);
    beam("carbon", -34, 17, 139, 26, 5, sign * 45, -0.06);
    for (let j = 0; j < 4; j++) beam("paint", 10 + j * 9, 15, 5, 16, 4, sign * 48, -0.33);
    for (let j = 0; j < (split ? 3 : 1); j++) {
      const height = split ? -10 - j * 17 : 10;
      line("steel", 3, [
        [-501, height, sign * 31],
        [-300, height, sign * 31],
        [-120, height, deck],
      ]);
      beam("paint", -435, height, 60, 9, 7, sign * 31, 0);
    }
  }
  mark(id, -51, 18, 48, 88);
  rivet(-114, 28, 44);
  rivet(43, 3, 44);
  if (compact) {
    turbine(shop, -198, -26, 48, 46);
    beam("wrap", 306, -3, 32, 108, 64, 0, 0.21);
  } else if (id === "osprey") {
    beam("carbon", -134, -57, 58, 96, 55, 0, -0.19);
    for (let i = 0; i < 6; i++) beam(i === 5 ? "paint" : "wrap", -133 - i * 2, -50 - i * 11, 61, 9, 59, 0, -0.15);
    for (let i = 0; i < 4; i++) beam("wrap", 326 + i * 14, 31, 11, 74, 69, 0, 0.16);
  } else {
    beam("blue", 336, 72, 181, 32, 74);
    for (let i = 0; i < 6; i++) beam("carbon", 285 + i * 18, 71, 10, 19, 76, 0, 0.31);
    for (const side of [-1, 1])
      line("wrap", 4, [
        [-155, -9, side * 34],
        [-21, -125, side * 46],
        [268, -103, side * 22],
        [382, 19, side * 27],
      ]);
  }
}

function tools(shop: Workshop, id: WeaponModel) {
  const { plate, beam, collar, line, rivet, mark } = shop;
  if (id !== "raven") {
    collar("steel", -246, 0, 36, 166);
    collar("carbon", -204, 0, 42, 81);
    for (let i = 0; i < 3; i++) collar(i === 1 ? "copper" : "blue", -232 + i * 12, 0, 44, 8);
  }
  if (id === "breaker") {
    plate(
      "blue",
      131,
      [-446, -116, -414, -146, -277, -146, -237, -106, -237, 115, -276, 146, -422, 146, -466, 123, -466, -117],
    );
    for (const sign of [-1, 1]) {
      beam("carbon", -357, sign * 144, 226, 38, 154);
      beam("steel", -357, sign * 160, 211, 20, 160);
      for (let i = 0; i < 9; i++) beam(i % 2 ? "silver" : "steel", -449 + i * 23, sign * 173, 17, 12, 151);
      beam("copper", -357, sign * 127, 201, 9, 146);
      for (let k = 0; k < 5; k++) beam("carbon", -403 + k * 23, sign * 98, 10, 24, 141, 0, -0.45);
    }
    turbine(shop, -357, 0, 83, 72);
    for (const sign of [-1, 1]) {
      for (const x of [-449, -264]) {
        beam("paint", x, 0, 17, 173, 136);
        beam("steel", x, 0, 10, 172, 139);
        for (let i = -3; i <= 3; i++) beam("carbon", x, 23 * i, 16, 10, 141, 0, 0.33);
      }
      line("copper", 4, [
        [-431, -115, sign * 71],
        [-463, -77, sign * 71],
        [-463, 72, sign * 71],
        [-430, 117, sign * 71],
      ]);
    }
    for (const x of [-445, -270]) for (const y of [-103, 103]) rivet(x, y, 66, 7);
  } else if (id === "raven") {
    // Blackened beak, swept lower edge and brass ferrule.
    plate("silver", 18, [-372, 51, -288, 152, -198, 212, -123, 225, -186, 185, -220, 129, -239, 54]);
    plate("blue", 33, [-350, 57, -280, 142, -199, 204, -219, 173, -255, 69]);
    plate("carbon", 30, [-383, -62, -328, -207, -217, -192, -150, -164, -186, -124, -275, -76]);
    plate("silver", 21, [-333, -203, -217, -189, -152, -158, -124, -194, -222, -231, -301, -230]);
    for (const s of [-1, 1])
      line("copper", 6, [
        [-441, 0, s * 41],
        [-384, 83, s * 38],
        [-283, 48, s * 36],
        [-265, -32, s * 35],
        [-389, -111, s * 30],
      ]);
    turbine(shop, -354, 0, 61, 44);
  } else if (id === "glacier") {
    plate(
      "silver",
      23,
      [
        -488, -91, -402, -64, -384, 72, -326, 176, -216, 242, -61, 258, -190, 213, -279, 145, -304, 44, -304, -98, -369,
        -146, -488, -145,
      ],
    );
    plate(
      "blue",
      58,
      [
        -477, -103, -386, -78, -363, 75, -313, 166, -218, 228, -152, 242, -223, 208, -297, 151, -330, 44, -327, -88,
        -377, -129, -477, -133,
      ],
    );
    beam("steel", -436, -142, 116, 36, 83, 0, -0.12);
    for (let i = 0; i < 6; i++) beam("carbon", -397 + i * 17, 44, 9, 46, 77, 0, 0.22);
    for (const s of [-1, 1])
      line("copper", 5, [
        [-382, 39, s * 41],
        [-302, 151, s * 31],
        [-207, 223, s * 26],
      ]);
    turbine(shop, -366, -24, 51, 42);
    line("blue", 7, [
      [-309, 7, 0],
      [-210, 98, 0],
      [-44, 88, 0],
      [69, 0, 0],
    ]);
  } else {
    plate("steel", 56, [-494, 62, -475, 103, 5, 102, 84, 18, 37, -32, -63, -149, -310, -179, -455, -153, -493, -118]);
    plate("blue", 80, [-485, 65, -457, 95, -5, 91, 58, 10, 13, -12, -128, -63, -371, -79, -472, -62]);
    plate(
      "silver",
      13,
      [-491, -102, -411, -129, -284, -142, -49, -118, 42, -41, -54, -175, -301, -208, -459, -174, -497, -128],
    );
    beam("carbon", -228, 72, 389, 21, 83);
    for (let i = 0; i < 12; i++) beam(i % 3 ? "steel" : "paint", -399 + i * 26, 74, 16, 19, 87, 0, 0.31);
    for (let i = 0; i < 5; i++) rivet(-399 + i * 64, -37, 41, 6);
    for (let j = 0; j < 7; j++) beam("carbon", -396 + 51 * j, -104, 34, 5, 58, 0, -0.07);
    turbine(shop, -426, 33, 38, 44);
    for (const sign of [-1, 1]) {
      beam("carbon", -245, 13, 232, 46, 5, sign * 42, 0.045);
      for (let i = 0; i < 9; i++) beam(i % 4 ? "blue" : "paint", -343 + i * 24, 8 + i, 13, 34, 7, sign * 44, 0.25);
    }
    for (const s of [-1, 1])
      line("copper", 4, [
        [-401, -61, s * 40],
        [-315, -96, s * 37],
        [-135, -82, s * 39],
        [-6, -29, s * 40],
      ]);
  }
  for (let i = 0; i < 5; i++) collar(i === 2 ? "paint" : i % 2 ? "carbon" : "steel", -195 + i * 13, 0, 47, 12);
  for (const s of [-1, 1]) beam("carbon", -77, 0, 122, 33, 9, s * (id === "butcher" ? 42 : 32));
  mark(id, -76, 0, id === "butcher" ? 47 : 37, 97);
  rivet(-131, 0, id === "butcher" ? 47 : 37);
  rivet(-21, 0, id === "butcher" ? 47 : 37);
  for (let i = 0; i < 4; i++) collar(i % 2 ? "wrap" : "copper", 23 + 12 * i, 0, 41, 8);
}

// Dedicated contour sets over the four Meshy masters. Measurements are
// cosmetic model coordinates, independent of the attachment sockets.
function frontier(shop:Workshop, id:WeaponModel) {
  const {plate,beam,line,collar,rivet,drum,mark}=shop;
  if (id==="eclipse") {
    // Hollow crescent with a double bevel and a suspended sun disc.
    const arc=(r:number,a:number,b:number)=>Array.from({length:32},(_,i)=>{
      const theta=a+(b-a)*i/31;
      return [-277+Math.cos(theta)*r,Math.sin(theta)*r];
    }).flat();
    plate("steel",38,[...arc(220,1.02,5.26),...arc(143,4.77,1.51)]);
    for(const side of [-1,1]){
      plate("blue",9,[...arc(197,1.23,5.05),...arc(147,4.72,1.56)],23*side);
      plate("paint",4,[...arc(180,1.48,4.8),...arc(155,4.67,1.61)],29*side);
      for(let i=0;i<11;i++){
        const a=1.63+.3*i;
        beam(i%3===0?"light":"copper",-277+Math.cos(a)*171,Math.sin(a)*171,27,4,4,33*side,a);
      }
    }
    beam("carbon",-254,0,376,56,54);
    for(let i=0;i<5;i++)collar(i===2?"paint":"copper",-191+i*15,0,46-i*1.5,11);
    turbine(shop,-293,0,86,42);
    mark("ECLIPSE",-91,0,29,96);
    return;
  }
  if(id==="kite"){
    // Two pairs of swept wings with exposed gold tension lines.
    for(const side of [-1,1]) {
      const z=side*272;
      for(const k of [-1,1]){
        const n=k>0?1:-.7;
        line("blue",16,[[-408,25,18*side],[-462,64*n,z*.36],[-429,147*n,z*.7],[-322,138*n,z]]);
        line("paint",6,[[-407,32,25*side],[-448,72*n,z*.37],[-419,152*n,z*.72],[-322,147*n,z]]);
        line("copper",3,[[-322,138*n,z],[74,41,side*22]]);
        drum("carbon",-322,138*n,45,24,z);
        for(let i=0;i<4;i++)drum((["steel","blue","paint","light"] as const)[i],-322,138*n,38-i*9,27+i*3,z,12);
      }
      line("steel",4,[[-322,-97,z],[-264,19,z*.9],[-322,138,z]]);
      line("light",3,[[-322,138,z],[-478,32,side*12]]);
      plate("carbon",10,[-180,42,-125,5,110,4,145,58,92,64,-129,57],side*35);
      for(let k=0;k<12;k++)beam(k%3===0?"copper":"paint",-108+k*17,35,10,34,8,side*44,-.36);
    }
    mark("KITE",221,16,39,116);
    return;
  }
  const compact=id==="harrier",y=compact?56:97;
  if(compact) {
    // Forward cowl, swept grip, curved box and skeletal heel.
    collar("blue",-346,y,42,134);
    for(let i=0;i<6;i++)collar(i===2?"copper":"steel",-405+i*18,y,47,8);
    plate("blue",67,[-253,74,-129,77,-123,31,123,30,202,77,284,72,334,25,319,-60,289,-68,226,-29,88,-18,-56,-4,-93,-37,-198,-20,-249,-2]);
    plate("carbon",51,[107,18,185,3,241,-149,205,-174,159,-161,155,-124]);
    plate("blue",49,[-98,9,-27,2,-62,-132,-111,-192,-174,-163,-123,-98]);
    for(const side of [-1,1]){
      for(let i=0;i<8;i++)beam("wrap",168+i*5,-54-i*12,60,8,8,side*27,-.26);
      for(let i=0;i<4;i++)line("steel",3,[[-80+i*12,-14,side*26],[-105+i*12,-110,side*26],[-146+i*12,-165,side*26]]);
      plate("paint",6,[171,45,266,56,309,20,294,-38,251,-20,193,5],side*37);
      for(let i=0;i<5;i++)beam("carbon",218+i*14,23,8,29,7,side*41,-.45);
    }
    line("steel",9,[[278,44,0],[407,53,0],[432,45,0],[442,-98,0],[314,-31,0]]);
    beam("wrap",441,-24,21,164,56,0,.06);
    beam("paint",-132,-168,87,23,59,0,.43);
    rivet(287,10,42);
  } else {
    collar("carbon",-276,y,79,169);
    for(const [h,z] of [[142,0],[52,40],[52,-40]]){
      collar("blue",-424,h,36,200,z);
      for(let i=0;i<8;i++)collar(i%4===1?"copper":"steel",-522+i*22,h,41,9,z);
      collar("carbon",-526,h,30,12,z);
      collar("light",-531,h,20,3,z);
    }
    for(let i=0;i<3;i++)collar(i===1?"paint":"blue",-349+i*18,y,93,16);
    plate("carbon",64,[-251,145,-112,149,-78,120,58,110,72,-38,-65,-65,-184,-36,-234,16]);
    turbine(shop,-84,-47,91,54);
    for(const side of [-1,1]){
      line("copper",8,[[-284,42,side*54],[-211,-73,side*55],[-160,-97,side*54]]);
      for(let i=0;i<6;i++)beam(i%2?"paint":"steel",330+i*23,10-i*4,14,74+i*7,80,0,.23);
    }
  }
  for(const side of [-1,1]){
    const x=compact?-8:-124;
    beam("steel",x,y-19,192,55,9,side*38);
    beam("carbon",x,y-19,184,48,9,side*43);
    for(let i=0;i<4;i++)beam(i===2?"copper":"light",x+47+i*10,y-19,5,24,4,side*49,-.3);
    rivet(x-84,y-19,47);
  }
  mark(id,compact?-27:-141,y-19,49,101);
}
