// Сцена фермы на экране входа: холмы, небо, облака и медленно вращающаяся жёлтая ушная бирка BoviID.
// Сначала всегда показывается неподвижная картинка (SVG, ≈3 КБ). Three.js (≈140 КБ) догружается потом —
// только если есть сеть, нет экономии трафика, телефон не слабый, есть WebGL и не включено «уменьшить движение».
// Форма входа работает сразу и не ждёт сцену. После входа сцена полностью выгружается.

const isDark = () => document.documentElement.dataset.theme === 'dark'
  || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

const PALETTE = () => isDark()
  ? { sky: '#0F1B24', skyLow: '#1A2C36', sun: '#E8E4C8', hills: ['#1F3A2A', '#24462F', '#2D5638'], cloud: '#3A4C55' }
  : { sky: '#BFE0F0', skyLow: '#E3F1F7', sun: '#FFE9A3', hills: ['#7DB36F', '#5E9E5A', '#3F7F47'], cloud: '#FFFFFF' };

// Неподвижная картинка: та же сцена, нарисованная SVG
function staticScene() {
  const p = PALETTE();
  return `<svg class="scene-static" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky}"/><stop offset="1" stop-color="${p.skyLow}"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#sky)"/>
    <circle cx="320" cy="62" r="26" fill="${p.sun}"/>
    <g fill="${p.cloud}" opacity=".9"><ellipse cx="90" cy="70" rx="34" ry="12"/><ellipse cx="112" cy="62" rx="22" ry="14"/><ellipse cx="250" cy="96" rx="28" ry="9"/></g>
    <ellipse cx="80" cy="300" rx="260" ry="90" fill="${p.hills[0]}"/>
    <ellipse cx="330" cy="310" rx="240" ry="95" fill="${p.hills[1]}"/>
    <ellipse cx="200" cy="335" rx="300" ry="85" fill="${p.hills[2]}"/>
    <g transform="translate(200 150) rotate(-8)">
      <path d="M-46 -64 h92 a10 10 0 0 1 10 10 v70 c0 30 -28 52 -56 52 s-56 -22 -56 -52 v-70 a10 10 0 0 1 10 -10z" fill="#F2C230" stroke="#2A2205" stroke-opacity=".35" stroke-width="2"/>
      <circle cx="0" cy="-44" r="8" fill="${p.sky}" stroke="#2A2205" stroke-opacity=".5" stroke-width="2"/>
      <text x="0" y="12" text-anchor="middle" font-family="Fira Sans, sans-serif" font-weight="700" font-size="26" fill="#2A2205">BoviID</text>
    </g>
  </svg>`;
}

// Можно ли тянуть 3D на этом устройстве прямо сейчас
function canUse3D() {
  if (!navigator.onLine || localStorage.getItem('boviid-offline') === '1') return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const c = navigator.connection;
  if (c?.saveData || /(^|-)2g$/.test(c?.effectiveType ?? '')) return false;
  if ((navigator.deviceMemory ?? 8) < 4 || (navigator.hardwareConcurrency ?? 8) < 4) return false;
  try { const t = document.createElement('canvas'); return !!(t.getContext('webgl2') || t.getContext('webgl')); } catch { return false; }
}

export function mountScene(box) {
  box.innerHTML = staticScene();
  let stopped = false, dispose = () => {};
  if (canUse3D()) {
    const start = () => !stopped && build(box).then(d => { if (stopped) d(); else dispose = d; })
      .catch(err => console.warn('3D-сцена не запустилась, остаётся картинка:', err));
    // только когда страница полностью загружена и браузер свободен: ввод логина ничто не тормозит
    const idle = () => 'requestIdleCallback' in window ? requestIdleCallback(start, { timeout: 3000 }) : setTimeout(start, 1000);
    const later = () => setTimeout(idle, 1200);
    document.readyState === 'complete' ? later() : addEventListener('load', later, { once: true });
  }
  return () => { stopped = true; dispose(); };
}

async function build(box) {
  const T = await import('../vendor/three-lite.min.js');
  const p = PALETTE();
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  box.append(canvas);

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  scene.background = new T.Color(p.sky);
  scene.fog = new T.Fog(p.skyLow, 14, 34);
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 1.4, 11);
  camera.lookAt(0, 0.9, 0);

  scene.add(new T.HemisphereLight(isDark() ? 0x6f8fa8 : 0xdff1ff, isDark() ? 0x1b2a20 : 0x5e9e5a, isDark() ? 1.4 : 1.9));
  const sunLight = new T.DirectionalLight(isDark() ? 0xcfd8e8 : 0xfff1d0, isDark() ? 1.2 : 2.2);
  sunLight.position.set(5, 8, 6);
  scene.add(sunLight);

  const disposables = [];
  const keep = (...xs) => { disposables.push(...xs); return xs[0]; };
  const mesh = (geo, mat) => new T.Mesh(keep(geo), keep(mat));

  // Солнце (или луна в тёмной теме)
  const sun = mesh(new T.SphereGeometry(0.9, 24, 16), new T.MeshBasicMaterial({ color: p.sun, fog: false }));
  sun.position.set(6.5, 5.2, -14);
  scene.add(sun);

  // Холмы: сплюснутые сферы, дальние светлее
  [[-6, -3.0, -10, 9, p.hills[0]], [7, -3.2, -8, 9, p.hills[1]], [0, -4.4, -3, 12, p.hills[2]]].forEach(([x, y, z, r, color]) => {
    const h = mesh(new T.SphereGeometry(r, 32, 16), new T.MeshStandardMaterial({ color, roughness: 1, flatShading: false }));
    h.scale.set(1.25, 0.32, 1);
    h.position.set(x, y, z);
    scene.add(h);
  });

  // Облака: несколько шаров, медленно плывут
  const clouds = new T.Group();
  const cloudMat = keep(new T.MeshStandardMaterial({ color: p.cloud, roughness: 1, transparent: true, opacity: isDark() ? 0.55 : 0.95 }));
  const puff = keep(new T.SphereGeometry(1, 14, 10));
  [[-6, 4.4, -12], [2, 5.4, -16], [8, 3.6, -11]].forEach(([x, y, z], i) => {
    const c = new T.Group();
    [[0, 0, 1.1], [1.1, 0.25, 0.85], [-1.0, 0.1, 0.8], [0.4, 0.5, 0.75]].forEach(([dx, dy, s]) => {
      const m = new T.Mesh(puff, cloudMat); m.position.set(dx, dy, 0); m.scale.set(s * 1.3, s * 0.75, s); c.add(m);
    });
    c.position.set(x, y, z); c.userData.speed = 0.12 + i * 0.05;
    clouds.add(c);
  });
  scene.add(clouds);

  // Ушная бирка: скруглённый верх, круглый низ, отверстие; надпись BoviID с обеих сторон
  const s = new T.Shape();
  const w = 1.15, top = 1.35, r = 0.18;
  s.moveTo(-w + r, top); s.lineTo(w - r, top); s.quadraticCurveTo(w, top, w, top - r);
  s.lineTo(w, -0.2); s.bezierCurveTo(w, -1.25, 0.6, -1.65, 0, -1.65); s.bezierCurveTo(-0.6, -1.65, -w, -1.25, -w, -0.2);
  s.lineTo(-w, top - r); s.quadraticCurveTo(-w, top, -w + r, top);
  const hole = new T.Path(); hole.absarc(0, 0.95, 0.2, 0, Math.PI * 2, true); s.holes.push(hole);
  const tagGeo = keep(new T.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 3, curveSegments: 16 }));
  tagGeo.center();
  const tag = new T.Group();
  // в тёмной теме бирка слегка «светится», чтобы оставаться самым ярким пятном
  tag.add(new T.Mesh(tagGeo, keep(new T.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.45, metalness: 0.05, emissive: isDark() ? 0x6b4e00 : 0x000000 }))));
  const label = document.createElement('canvas'); label.width = 512; label.height = 256;
  const g = label.getContext('2d');
  g.fillStyle = '#2A2205'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '700 150px "Fira Sans", sans-serif'; g.fillText('BoviID', 256, 128);
  const tex = keep(new T.CanvasTexture(label)); tex.colorSpace = T.SRGBColorSpace;
  const labelMat = keep(new T.MeshBasicMaterial({ map: tex, transparent: true }));
  const labelGeo = keep(new T.PlaneGeometry(1.9, 0.95));
  const front = new T.Mesh(labelGeo, labelMat); front.position.set(0, -0.35, 0.125);
  const back = new T.Mesh(labelGeo, labelMat); back.position.set(0, -0.35, -0.125); back.rotation.y = Math.PI;
  tag.add(front, back);
  tag.position.set(0, 0.9, 4.2);
  tag.scale.setScalar(1.15);
  tag.rotation.z = -0.08;
  scene.add(tag);

  // Размер — по контейнеру
  const resize = () => {
    const { width, height } = box.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // чем уже и выше область, тем дальше камера — бирка всегда целиком и занимает около половины высоты
    const aspect = width / height;
    camera.position.z = aspect >= 1.3 ? 11 : 11 + (1.3 - aspect) * 12;   // на узком экране чуть дальше, чтобы бирка помещалась
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize); ro.observe(box); resize();

  // Анимация не чаще 40 кадров в секунду; пауза, когда вкладка скрыта
  let raf = 0, last = 0, t0 = performance.now();
  const frame = now => {
    raf = requestAnimationFrame(frame);
    if (document.hidden || now - last < 25) return;
    const dt = Math.min((now - last) / 1000, 0.1); last = now;
    const t = (now - t0) / 1000;
    tag.rotation.y += dt * 0.55;
    tag.position.y = 0.9 + Math.sin(t * 1.2) * 0.08;
    clouds.children.forEach(c => { c.position.x += dt * c.userData.speed; if (c.position.x > 12) c.position.x = -12; });
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);
  requestAnimationFrame(() => canvas.classList.add('on'));   // мягко проявляется поверх картинки

  return () => {
    cancelAnimationFrame(raf); ro.disconnect();
    disposables.forEach(d => d.dispose?.());
    renderer.dispose(); renderer.forceContextLoss?.();
    canvas.remove();
  };
}
