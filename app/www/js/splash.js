// Pantalla de inicio: "Mineros" sube desde abajo y el diente de león suelta sus semillas.
const NS = "http://www.w3.org/2000/svg";
const CX = 100, CY = 125;

function seedShape(x, y, len, angleDeg) {
  // Rayo con su "paraguas" de 5 filamentos en la punta (como el logo)
  const g = document.createElementNS(NS, "g");
  const a = (angleDeg * Math.PI) / 180;
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  const line = (x1, y1, x2, y2, w) => {
    const l = document.createElementNS(NS, "line");
    Object.entries({ x1, y1, x2, y2, stroke: "#7AC943", "stroke-width": w, "stroke-linecap": "round" }).forEach(([k, v]) => l.setAttribute(k, v));
    g.appendChild(l);
  };
  line(x, y, ex, ey, 2.4);
  for (let k = -2; k <= 2; k++) {
    const b = a + k * 0.42;
    line(ex, ey, ex + Math.cos(b) * 11, ey + Math.sin(b) * 11, 1.8);
  }
  return g;
}

export function playSplash() {
  const el = document.getElementById("splash");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const rays = document.getElementById("rays"), seeds = document.getElementById("seeds");
  // Cada semilla se dibuja UNA sola vez: las de arriba a la derecha aparecen
  // con las demás y después se desprenden y se van (no quedan dobles).
  const N = 18;
  const flyOrder = { "-50": 0, "-30": 1, "-10": 2, "-70": 3, "10": 4 };
  for (let i = 0; i < N; i++) {
    const ang = -90 + (360 / N) * i;
    if (ang > 45 && ang < 135) continue; // hueco donde nace el tallo
    const g = seedShape(CX, CY, 44, ang);
    const pop = 0.25 + i * 0.025;
    const k = flyOrder[String(ang)];
    if (k === undefined) {
      g.classList.add("ray");
      g.style.animationDelay = `${pop}s`;
      rays.appendChild(g);
    } else {
      g.classList.add("seed");
      g.style.animationDelay = `${pop}s, ${1.0 + k * 0.15}s`;
      g.style.setProperty("--dx", `${70 + k * 25}px`);
      g.style.setProperty("--dy", `${-120 - k * 22}px`);
      g.style.setProperty("--rot", `${25 + k * 12}deg`);
      seeds.appendChild(g);
    }
  }
  return new Promise((resolve) => {
    setTimeout(() => {
      el.classList.add("fade");
      setTimeout(() => { el.remove(); resolve(); }, 450);
    }, reduce ? 500 : 2700);
  });
}
