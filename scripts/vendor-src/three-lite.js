// Только те части Three.js, что нужны сцене фермы на экране входа.
// Собирается в app/vendor/three-lite.min.js командой npm run assets (esbuild убирает всё лишнее).
export {
  Scene, PerspectiveCamera, WebGLRenderer, Color, Fog, Group, Mesh,
  HemisphereLight, DirectionalLight, AmbientLight,
  SphereGeometry, PlaneGeometry, ExtrudeGeometry, CircleGeometry, CylinderGeometry, ConeGeometry,
  MeshStandardMaterial, MeshBasicMaterial, CanvasTexture, Shape, Path,
  SRGBColorSpace, DoubleSide, MathUtils,
} from 'three';
