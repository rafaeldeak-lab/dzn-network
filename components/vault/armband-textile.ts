import * as T from "three";
import type { VaultCatalogItem } from "@/lib/vault";
import { gearFamily } from "@/lib/survivor";

const units = {
  whiteout: ["GLACIER", "M-53 31 -9 -43 7 -17 19 -32 54 31 30 31 18 8 10 21 -9 -11 -33 31Z M-18 31 -8 13 2 31Z"],
  quarantine: ["RIFY", "M-5 -48H5L14 9 5 20H-5L-14 9Z M-9 28H9V44H-9Z"],
  rescue: ["MEDIC", "M-16 -43H16V-16H43V16H16V43H-16V16H-43V-16H-16Z"],
  ashfall: ["CINDER", "M4 -54Q5 -22 29 -9L33 -30Q65 18 11 49Q26 24 1 4Q-19 24 -9 48Q-59 23 -26 -21L-22 -1Q-4 -15 4 -54Z"],
  coast: ["COAST", "M-7 -20H-31V-8H-7V27Q-22 26 -30 13L-19 11 -45 -2 -42 25 -36 21Q-21 42 0 46Q21 42 36 21L42 25 45 -2 19 11 30 13Q22 26 7 27V-8H31V-20H7V-26H-7Z"],
};

// A single continuous UV print for the fabric, independent of the viewer camera.
export function armbandTextile(item: VaultCatalogItem, dye: string) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1536;
  canvas.height = 256;
  const c = canvas.getContext("2d");
  if (!c) return null;
  const family = gearFamily(item) ?? "coast";
  const [unit, symbol] = units[family];
  const dark = "#111921";
  const trim = item.rarity === "mythic" ? "#ffe096" : "#edf3eb";
  const panel = (x: number, y: number, width: number, height: number, radius: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, width, height, radius);
    c.fill();
  };
  const sew = (x: number, y: number, width: number, height: number, stroke: string) => {
    c.setLineDash([7, 4]);
    c.lineWidth = 2;
    c.strokeStyle = stroke;
    c.beginPath();
    c.roundRect(x, y, width, height, 9);
    c.stroke();
    c.setLineDash([]);
  };

  c.fillStyle = dye;
  c.fillRect(0, 0, 1536, 256);
  c.fillStyle = "#12182138";
  c.fillRect(0, 0, 1536, 256);
  for (let i = 0; i < 1536; i += 64) {
    c.save();
    c.translate(i, 128);
    c.fillStyle = family === "quarantine" ? "#131a21d9" : "#10162275";
    const repeat = {
      whiteout: "M-32 28L0 -26 32 28V51L0 -3 -32 51Z M-32 -18L0 -65 32 -18V-3L0 -49 -32 -3Z",
      coast: "M-32 -18Q0 -60 32 -18V1Q0 -32 -32 1Z M-32 24Q0 -18 32 24V43Q0 10 -32 43Z",
      rescue: "M-32 0H-14L-5 -47 11 24 17 0H32V10H25L10 58 -4 -6 -7 10H-32Z",
      quarantine: "M-38 63L19 -63H47L-10 63Z",
      ashfall: "M-27 60L-15 0 22 -60 16 -14 27 -24 14 25Z",
    };
    c.fill(new Path2D(repeat[family]));
    c.restore();
  }
  for (const y of [26, 211]) {
    panel(0, y, 1536, 19, 0, dark);
    panel(0, y + 6, 1536, 5, 0, trim);
  }
  sew(-10, 17, 1556, 222, "#081018cb");
  sew(-10, 21, 1556, 214, "#fffbd7bd");

  // Place the insignia just outside the forward seam, with the call sign on the flank.
  c.save();
  c.translate(839, 128);
  c.shadowColor = "#060809";
  c.shadowBlur = 8;
  c.shadowOffsetY = 5;
  panel(-108, -98, 216, 196, 24, "#09101a");
  c.shadowBlur = c.shadowOffsetY = 0;
  panel(-102, -93, 204, 186, 20, "#202832");
  sew(-96, -86, 192, 172, "#b0b3a8");
  const crest = new Path2D("M-75 -47L0 -73 75 -47 65 23 0 75 -65 23Z");
  c.fillStyle = dark;
  c.fill(crest);
  c.strokeStyle = dye;
  c.lineWidth = 8;
  c.stroke(crest);
  c.fillStyle = trim;
  c.fill(new Path2D(symbol));
  if (family === "coast") {
    c.strokeStyle = trim;
    c.beginPath();
    c.arc(0, -37, 11, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();

  panel(1030, 55, 314, 146, 13, dark);
  sew(1037, 62, 300, 132, "#99a69c");
  c.textAlign = "center";
  c.fillStyle = trim;
  c.font = "italic 1000 94px Arial, sans-serif";
  c.fillText("DZN", 1184, 141);
  c.fillStyle = dye;
  c.font = "bold 29px monospace";
  c.fillText(unit + " / " + item.rarity.toUpperCase(), 1187, 180);
  // Return strap, box stitching and a dark keeper on the reverse.
  panel(133, 36, 420, 184, 8, "#10151c");
  panel(141, 42, 402, 170, 6, dye);
  sew(150, 53, 380, 149, "#181f29");
  c.strokeStyle = "#212632a0";
  c.lineWidth = 4;
  c.stroke(new Path2D("M158 61L293 194H158L293 61Z"));
  panel(366, 19, 68, 218, 6, "#19202a");
  sew(375, 28, 50, 200, "#b8bfc9");
  // Seat the thread in the binding and break up the dye along the weave.
  const shade = c.createLinearGradient(0, 0, 0, 256);
  for (const [stop, tone] of [[0, "#020611f0"], [.16, "#03060633"], [.38, "#fffff506"],
    [.77, "#07111e2a"], [1, "#010311c7"]] as const) shade.addColorStop(stop, tone);
  c.fillStyle = shade;
  c.fillRect(0, 0, 1536, 256);
  // Alternating warp and weft threads. Mipmaps filter the weave at outfit scale.
  const pattern = document.createElement("canvas");
  pattern.width = pattern.height = 128;
  const thread = pattern.getContext("2d")!;
  for (let i = 0; i < 128; i += 4) {
    thread.fillStyle = "#04081054";
    thread.fillRect(0, i, 128, 1);
    thread.fillRect(i, 0, 1, 128);
    for (let j = 0; j < 128; j += 4) {
      thread.fillStyle = Math.sin(i * 104 + j * 97) > 0 ? "#fff9df28" : "#06071435";
      thread.fillRect(i + 1, j + 1, 3, 2);
    }
  }
  c.fillStyle = c.createPattern(pattern, "repeat")!;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const cloth = new T.CanvasTexture(canvas);
  cloth.colorSpace = T.SRGBColorSpace;
  cloth.anisotropy = 8;
  return cloth;
}
