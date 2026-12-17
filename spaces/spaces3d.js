import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const PALETTES = {
  light: {
    bg: 0xf4f6f8,
    gridMain: 0xd5dfe8,
    gridSub: 0xe2e8f0,
    corridor: 0xe6ecf2,
    corridorEdge: 0xcbd5e1,
    stair: 0x1e3a8a,
    stairEdge: 0x172e6e,
    stairText: "#ffffff",
    restroom: 0xefe4f6,
    restroomEdge: 0xd0b4e3,
    restroomText: "#5b3a7c",
    terrace: 0xe3f2e3,
    terraceEdge: 0xb8d9b8,
    terraceText: "#3f6a46",
    utility: 0xdde3e8,
    utilityEdge: 0xb8c5d0,
    utilityText: "#475569",
    entrance: 0xc96a1b,
    entranceEdge: 0x9a4b0b,
    entranceText: "#ffffff",
    classroom: 0xe8f0fc,
    classroomEdge: 0x94a9c4,
    classroomText: "#334854",
    office: 0xe4f6ec,
    officeEdge: 0x89b89e,
    officeText: "#334854",
    research: 0xfcf2dc,
    researchEdge: 0xc9b180,
    researchText: "#334854",
    roomUtility: 0xe8edf2,
    roomUtilityEdge: 0x94a3b8,
    roomUtilityText: "#334854",
    filled: 0xa8e2d6,
    filledEdge: 0x17645b,
    filledText: "#0d4b44",
    selected: 0xffcfb3,
    selectedEdge: 0xd95d24,
    selectedText: "#7a2d0a",
    courtyardPlatform: 0xeae3d2,
    courtyardPlatformEdge: 0xbcb096,
    courtyardSlope: 0xeae3d2,
    courtyardSlopeEdge: 0xbcb096,
    entryApron: 0xd4dde5,
    entryApronEdge: 0x93a4b5,
  },
  dark: {
    bg: 0x12161e,
    gridMain: 0x242c3a,
    gridSub: 0x1a202b,
    corridor: 0x252d38,
    corridorEdge: 0x3b4759,
    stair: 0x294b87,
    stairEdge: 0x5c89d9,
    stairText: "#ffffff",
    restroom: 0x40304f,
    restroomEdge: 0x8466a1,
    restroomText: "#dfc5f5",
    terrace: 0x303e29,
    terraceEdge: 0x678558,
    terraceText: "#c5dca8",
    utility: 0x353d49,
    utilityEdge: 0x6f7e94,
    utilityText: "#cbd5e1",
    entrance: 0xb45309,
    entranceEdge: 0xf59e0b,
    entranceText: "#ffffff",
    classroom: 0x293e5c,
    classroomEdge: 0x5d82b8,
    classroomText: "#b8d0ff",
    office: 0x234438,
    officeEdge: 0x4f9179,
    officeText: "#a7e3c0",
    research: 0x4d3b23,
    researchEdge: 0xa17e4d,
    researchText: "#f5d094",
    roomUtility: 0x353d49,
    roomUtilityEdge: 0x6f7e94,
    roomUtilityText: "#cbd5e1",
    filled: 0x16494e,
    filledEdge: 0x2dd4bf,
    filledText: "#7ceee0",
    selected: 0x6e3118,
    selectedEdge: 0xf5844c,
    selectedText: "#ffd4bd",
    courtyardPlatform: 0x3b362e,
    courtyardPlatformEdge: 0x7a6f5d,
    courtyardSlope: 0x3b362e,
    courtyardSlopeEdge: 0x7a6f5d,
    entryApron: 0x313a47,
    entryApronEdge: 0x5a697d,
  },
};

const WORLD_W = 50;
const WORLD_D = 34.2; // 1000 : 684 ratio
const EXPLODE_SPACING = 1.6;
const ROOM_HEIGHT_SCALE = 1.08;
const FOCUS_SPLIT_UP = 5.4;
const FOCUS_SPLIT_DOWN = 2.6;
const COURTYARD_THICKNESS = 0.16;

const LABEL_FONT = '800 64px system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif';
const LABEL_BASE_WORLD_H = 0.88;

// Exterior gray arrival platforms extending outward from 1F 主入口 (south) and 2F 西入口 (west)
const ENTRANCE_APRONS_BY_FLOOR = {
  "1F": [{ x: 42.3, y: 98.57, w: 15.3, h: 14.5 }],
  "2F": [{ x: -8.63, y: 33.65, w: 9.9, h: 22.0 }],
};

// Outdoor courtyard stepped platforms (2F -> 1.5F -> 1F -> B1) & connecting slopes (shown in 全樓層 mode)
const COURTYARD_PLATFORM_SPECS = [
  { x: 13.5, y: 38.2, w: 11.3, h: 11.2, level: "2F" },
  { x: 13.5, y: 68.5, w: 11.3, h: 14.3, level: "1.5F" },
  { x: 42.2, y: 68.5, w: 16.4, h: 14.3, level: "1F" },
  { x: 76.8, y: 49.6, w: 11.1, h: 33.2, level: "B1" },
];

const COURTYARD_RAMP_SPECS = [
  { x: 13.5, y: 49.4, w: 11.3, h: 19.1, axis: "z", from: "2F", to: "1.5F" },
  { x: 24.8, y: 68.5, w: 17.4, h: 14.3, axis: "x", from: "1.5F", to: "1F" },
  { x: 58.6, y: 68.5, w: 18.2, h: 14.3, axis: "x", from: "1F", to: "B1" },
];

function pctToWorld(x, y, w, h) {
  const ww = (w / 100) * WORLD_W;
  const wd = (h / 100) * WORLD_D;
  const cx = ((x + w / 2) / 100) * WORLD_W - WORLD_W / 2;
  const cz = ((y + h / 2) / 100) * WORLD_D - WORLD_D / 2;
  return { cx, cz, ww, wd };
}

function make2DShape(w, d, shapeType, cornerR = 0.14) {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hd = d / 2;
  const cr = Math.min(cornerR, hw * 0.35, hd * 0.35);

  if (shapeType === "stadium-right") {
    const r = Math.min(hd, hw);
    const arcX = hw - r;
    shape.moveTo(-hw + cr, -hd);
    shape.lineTo(arcX, -hd);
    shape.absarc(arcX, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-hw + cr, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - cr);
    shape.lineTo(-hw, -hd + cr);
    shape.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
    return shape;
  }

  shape.moveTo(-hw + cr, -hd);
  shape.lineTo(hw - cr, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + cr);
  shape.lineTo(hw, hd - cr);
  shape.quadraticCurveTo(hw, hd, hw - cr, hd);
  shape.lineTo(-hw + cr, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - cr);
  shape.lineTo(-hw, -hd + cr);
  shape.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
  return shape;
}

function drawLabelCanvas(canvas, text, color) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = LABEL_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
}

function createLabelPlane(text, w, d, color) {
  const canvas = document.createElement("canvas");
  const measureCtx = canvas.getContext("2d");
  measureCtx.font = LABEL_FONT;
  const textW = Math.ceil(measureCtx.measureText(text).width);
  canvas.width = Math.max(64, textW + 28);
  canvas.height = 96;
  drawLabelCanvas(canvas, text, color);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });

  const idealW = LABEL_BASE_WORLD_H * (canvas.width / canvas.height);
  const scale = Math.min(1, (w * 0.88) / idealW, (d * 0.82) / LABEL_BASE_WORLD_H);
  const planeW = idealW * scale;
  const planeD = LABEL_BASE_WORLD_H * scale;

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeD), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.canvas = canvas;
  mesh.userData.text = text;
  mesh.userData.lastColor = color;
  return mesh;
}

function updateLabelColor(labelMesh, color) {
  if (!labelMesh || labelMesh.userData.lastColor === color) return;
  labelMesh.userData.lastColor = color;
  drawLabelCanvas(labelMesh.userData.canvas, labelMesh.userData.text, color);
  labelMesh.material.map.needsUpdate = true;
}

function getArchBaseHeight(kind) {
  switch (kind) {
    case "corridor": return 0.16;
    case "terrace": return 0.2;
    case "entrance": return 0.26;
    case "stair": return 1.15;
    case "restroom": return 0.72;
    case "utility": return 0.7;
    default: return 0.16;
  }
}

function getRoomBaseHeight(slot, isFilled) {
  if (slot.shape === "stadium-right") return 1.15;
  if (isFilled) return 0.98;
  if (slot.category === "classroom") return 0.84;
  if (slot.category === "office") return 0.8;
  if (slot.category === "research") return 0.76;
  return 0.68;
}

function writeRampGeometry(posAttr, edgePosAttr, x1, x2, z1, z2, yStart, yEnd, axis) {
  const t = COURTYARD_THICKNESS;
  const yNW = yStart;
  const yNE = axis === "x" ? yEnd : yStart;
  const ySE = yEnd;
  const ySW = axis === "z" ? yEnd : yStart;

  const b00 = [x1, yNW, z1],     b10 = [x2, yNE, z1],     b11 = [x2, ySE, z2],     b01 = [x1, ySW, z2];
  const t00 = [x1, yNW + t, z1], t10 = [x2, yNE + t, z1], t11 = [x2, ySE + t, z2], t01 = [x1, ySW + t, z2];

  const verts = [
    ...t00, ...t01, ...t11, ...t00, ...t11, ...t10,
    ...b00, ...b11, ...b01, ...b00, ...b10, ...b11,
    ...b01, ...b11, ...t11, ...b01, ...t11, ...t01,
    ...b10, ...b00, ...t00, ...b10, ...t00, ...t10,
    ...b11, ...b10, ...t10, ...b11, ...t10, ...t11,
    ...b00, ...b01, ...t01, ...b00, ...t01, ...t00,
  ];
  posAttr.array.set(verts);
  posAttr.needsUpdate = true;

  const edgeVerts = [
    ...t00, ...t10, ...t10, ...t11, ...t11, ...t01, ...t01, ...t00,
    ...b00, ...b10, ...b10, ...b11, ...b11, ...b01, ...b01, ...b00,
    ...b00, ...t00, ...b10, ...t10, ...b11, ...t11, ...b01, ...t01,
  ];
  edgePosAttr.array.set(edgeVerts);
  edgePosAttr.needsUpdate = true;
}

export function createFloorMap3DViewer({
  stageEl,
  tooltipEl,
  floorMaps,
  initialFloor = "2F",
  getRoomForSlot,
  getRoomName,
  translate,
  getTheme,
  matchesSlot,
  onRoomClick,
  onEmptyDblClick,
  onStateChange,
}) {
  let theme = getTheme() === "dark" ? "dark" : "light";
  let isActive = false;
  let rafId = 0;
  let shadowsEnabled = true;
  let lastGridTheme = null;
  let viewMode = "single"; // "single" | "stack"
  let stackShowAll = false;
  let activeFloorIdx = Math.max(0, floorMaps.findIndex((f) => f.floor === initialFloor));
  let hoveredRoom = null;
  let selectedRoom = null;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTES[theme].bg);

  const initW = Math.max(300, stageEl.clientWidth || 800);
  const initH = Math.max(200, stageEl.clientHeight || 547);
  const camera = new THREE.PerspectiveCamera(38, initW / initH, 0.2, 400);
  camera.position.set(0, 34, 34);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(initW, initH);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  stageEl.replaceChildren(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.minDistance = 10;
  controls.maxDistance = 120;

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x8ea2b8, 1.05);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfffdf8, 1.15);
  dirLight.position.set(26, 46, 24);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.camera.near = 10;
  dirLight.shadow.camera.far = 140;
  dirLight.shadow.camera.left = -36;
  dirLight.shadow.camera.right = 36;
  dirLight.shadow.camera.top = 36;
  dirLight.shadow.camera.bottom = -36;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0xcde4ff, 0.42);
  fillLight.position.set(-28, 22, -20);
  scene.add(fillLight);

  let gridHelper = new THREE.GridHelper(90, 30, PALETTES[theme].gridMain, PALETTES[theme].gridSub);
  gridHelper.position.y = -0.35;
  gridHelper.material.transparent = true;
  gridHelper.material.opacity = 0.35;
  scene.add(gridHelper);

  const buildingGroup = new THREE.Group();
  scene.add(buildingGroup);

  const floorGroups = [];
  const interactiveMeshes = [];
  const entryByCode = new Map();

  function buildFloor(fm, floorIdx) {
    const group = new THREE.Group();
    group.userData = { floorIdx, fm, archItems: [], roomItems: [] };

    // 0. Exterior gray arrival platforms (1F 主入口 / 2F 西入口)
    for (const apron of ENTRANCE_APRONS_BY_FLOOR[fm.floor] || []) {
      const { cx, cz, ww, wd } = pctToWorld(apron.x, apron.y, apron.w, apron.h);
      const baseH = 0.16;
      const shape = make2DShape(ww, wd, "rect", 0.12);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 4 });
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.85,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cx, 0, cz);
      mesh.scale.set(1, 1, baseH);
      mesh.castShadow = false;
      mesh.receiveShadow = true;

      const edgeLines = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 24),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 })
      );
      mesh.add(edgeLines);

      group.add(mesh);
      group.userData.archItems.push({ mesh, edgeLines, labelMesh: null, kind: "entryApron", baseH });
    }

    // 1. Architectural structures (corridors act directly as the floor base)
    for (const item of fm.structures || []) {
      if (item.kind === "note") continue;
      const { cx, cz, ww, wd } = pctToWorld(item.x, item.y, item.w, item.h);
      const baseH = getArchBaseHeight(item.kind);
      const shape = make2DShape(ww, wd, item.shape, item.kind === "entrance" ? wd / 2 : 0.08);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 1,
        bevelEnabled: false,
        curveSegments: item.shape === "stadium-right" ? 24 : 4,
      });
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: item.kind === "stair" ? 0.55 : 0.82,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cx, 0, cz);
      mesh.scale.set(1, 1, baseH);
      mesh.castShadow = item.kind !== "corridor" && item.kind !== "terrace";
      mesh.receiveShadow = true;

      let edgeLines = null;
      if (item.kind !== "corridor") {
        edgeLines = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo, 24),
          new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65 })
        );
        mesh.add(edgeLines);
      }

      let labelMesh = null;
      if (item.label && item.kind !== "corridor") {
        const name = translate(item.label);
        const shortLabel = name.slice(0, 6);
        labelMesh = createLabelPlane(shortLabel, ww, wd, "#ffffff");
        const labelX = item.shape === "stadium-right" ? cx - ww * 0.06 : cx;
        labelMesh.position.set(labelX, baseH + 0.04, cz);
        group.add(labelMesh);
      }

      group.add(mesh);
      group.userData.archItems.push({ mesh, edgeLines, labelMesh, label: item.label, kind: item.kind, baseH });
    }

    // 2. Interactive fixed rooms
    for (const slot of fm.slots) {
      const isFilled = Boolean(getRoomForSlot(slot));
      const { cx, cz, ww, wd } = pctToWorld(slot.x, slot.y, slot.w, slot.h);
      const inset = Math.min(0.06, ww * 0.08, wd * 0.08);
      const rw = Math.max(0.2, ww - inset * 2);
      const rd = Math.max(0.2, wd - inset * 2);
      const baseH = getRoomBaseHeight(slot, isFilled);

      const shape = make2DShape(rw, rd, slot.shape, 0.14);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 1,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.025,
        bevelSegments: 2,
        curveSegments: slot.shape === "stadium-right" ? 28 : 4,
      });
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.04,
        transparent: true,
        opacity: 1,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cx, 0.01, cz);
      mesh.scale.set(1, 1, baseH * ROOM_HEIGHT_SCALE);
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const edgeLines = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 24),
        new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.72 })
      );
      mesh.add(edgeLines);

      const labelMesh = createLabelPlane(slot.code, rw, rd, PALETTES[theme].classroomText);
      const labelX = slot.shape === "stadium-right" ? cx - rw * 0.06 : cx;
      labelMesh.position.set(labelX, baseH * ROOM_HEIGHT_SCALE * 1.03 + 0.055, cz);
      group.add(labelMesh);

      const entry = {
        floorIdx,
        floor: fm.floor,
        slot,
        isFilled,
        baseH,
        cx,
        cz,
        mesh,
        edgeLines,
        labelMesh,
        hoverOffset: 0,
      };
      mesh.userData.roomEntry = entry;
      group.add(mesh);
      group.userData.roomItems.push(entry);
      interactiveMeshes.push(mesh);
      entryByCode.set(slot.code, entry);
    }

    buildingGroup.add(group);
    return group;
  }

  floorMaps.forEach((fm, idx) => {
    floorGroups.push(buildFloor(fm, idx));
  });

  // Outdoor courtyard stepped platforms & live-tilting slopes (shown only in 全樓層 mode)
  const courtyardGroup = new THREE.Group();
  courtyardGroup.visible = false;
  buildingGroup.add(courtyardGroup);

  const courtyardPlatforms = [];
  const courtyardRamps = [];

  function getCourtyardLevelY(level) {
    const yB1 = floorGroups[0] ? floorGroups[0].position.y : 0;
    const y1F = floorGroups[1] ? floorGroups[1].position.y : EXPLODE_SPACING;
    const y2F = floorGroups[2] ? floorGroups[2].position.y : EXPLODE_SPACING * 2;
    if (level === "B1") return yB1;
    if (level === "1F") return y1F;
    if (level === "1.5F") return (y1F + y2F) / 2;
    return y2F;
  }

  for (const spec of COURTYARD_PLATFORM_SPECS) {
    const { cx, cz, ww, wd } = pctToWorld(spec.x, spec.y, spec.w, spec.h);
    const geo = new THREE.BoxGeometry(ww, COURTYARD_THICKNESS, wd);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.04 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, COURTYARD_THICKNESS / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edgeLines = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.82 })
    );
    mesh.add(edgeLines);
    const group = new THREE.Group();
    group.add(mesh);
    courtyardGroup.add(group);
    courtyardPlatforms.push({ spec, group, mesh, edgeLines });
  }

  for (const spec of COURTYARD_RAMP_SPECS) {
    const { cx, cz, ww, wd } = pctToWorld(spec.x, spec.y, spec.w, spec.h);
    const x1 = cx - ww / 2;
    const x2 = cx + ww / 2;
    const z1 = cz - wd / 2;
    const z2 = cz + wd / 2;
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(new Float32Array(36 * 3), 3);
    geo.setAttribute("position", posAttr);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.04 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edgeGeo = new THREE.BufferGeometry();
    const edgePosAttr = new THREE.BufferAttribute(new Float32Array(24 * 3), 3);
    edgeGeo.setAttribute("position", edgePosAttr);
    const edgeLines = new THREE.LineSegments(
      edgeGeo,
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.82 })
    );
    courtyardGroup.add(mesh, edgeLines);
    courtyardRamps.push({
      spec, x1, x2, z1, z2, geo, posAttr, edgeGeo, edgePosAttr, mesh, edgeLines,
      lastYStart: NaN, lastYEnd: NaN,
    });
  }

  function syncCourtyardGeometry() {
    const visible = viewMode === "stack" && stackShowAll;
    courtyardGroup.visible = visible;
    if (!visible) return;

    for (const p of courtyardPlatforms) {
      p.group.position.y = getCourtyardLevelY(p.spec.level);
    }
    for (const r of courtyardRamps) {
      const yStart = getCourtyardLevelY(r.spec.from);
      const yEnd = getCourtyardLevelY(r.spec.to);
      if (Math.abs(yStart - r.lastYStart) < 1e-4 && Math.abs(yEnd - r.lastYEnd) < 1e-4) continue;
      r.lastYStart = yStart;
      r.lastYEnd = yEnd;
      writeRampGeometry(r.posAttr, r.edgePosAttr, r.x1, r.x2, r.z1, r.z2, yStart, yEnd, r.spec.axis);
      r.geo.computeVertexNormals();
      r.geo.computeBoundingSphere();
      r.edgeGeo.computeBoundingSphere();
    }
  }

  function getRoomColor(entry, pal) {
    if (selectedRoom === entry) return pal.selected;
    if (entry.isFilled) return pal.filled;
    switch (entry.slot.category) {
      case "classroom": return pal.classroom;
      case "office": return pal.office;
      case "research": return pal.research;
      case "utility": return pal.roomUtility;
      default: return pal.classroom;
    }
  }

  function getRoomEdgeColor(entry, pal) {
    if (selectedRoom === entry) return pal.selectedEdge;
    if (entry.isFilled) return pal.filledEdge;
    switch (entry.slot.category) {
      case "classroom": return pal.classroomEdge;
      case "office": return pal.officeEdge;
      case "research": return pal.researchEdge;
      case "utility": return pal.roomUtilityEdge;
      default: return pal.classroomEdge;
    }
  }

  function getRoomLabelColor(entry, pal) {
    if (selectedRoom === entry) return pal.selectedText;
    if (entry.isFilled) return pal.filledText;
    switch (entry.slot.category) {
      case "classroom": return pal.classroomText;
      case "office": return pal.officeText;
      case "research": return pal.researchText;
      case "utility": return pal.roomUtilityText;
      default: return pal.classroomText;
    }
  }

  let introHeightFactor = 1;
  let introAnim = null;

  function getEffectiveArchHeight(arch) {
    if (arch.kind === "corridor" || arch.kind === "terrace" || arch.kind === "entryApron") {
      return arch.baseH;
    }
    return Math.max(0.06, arch.baseH * Math.max(0.45, ROOM_HEIGHT_SCALE) * introHeightFactor);
  }

  function getEffectiveRoomHeight(entry) {
    return Math.max(0.06, entry.baseH * ROOM_HEIGHT_SCALE * introHeightFactor);
  }

  function syncFloorHeights(fg) {
    for (const arch of fg.userData.archItems) {
      const h = getEffectiveArchHeight(arch);
      arch.mesh.scale.z = h;
      if (arch.labelMesh) {
        arch.labelMesh.position.y = h + 0.04;
      }
    }
    for (const entry of fg.userData.roomItems) {
      const h = getEffectiveRoomHeight(entry);
      entry.mesh.scale.z = h;
      entry.labelMesh.position.y = 0.01 + entry.hoverOffset + h * 1.03 + 0.045;
    }
  }

  function cancelIntroAnim() {
    if (!introAnim && introHeightFactor === 1) return;
    introAnim = null;
    introHeightFactor = 1;
    for (const fg of floorGroups) syncFloorHeights(fg);
  }

  function applyColorsAndOpacity() {
    const pal = PALETTES[theme];
    const isDark = theme === "dark";
    scene.background.setHex(pal.bg);

    hemiLight.intensity = isDark ? 1.45 : 1.05;
    dirLight.intensity = isDark ? 1.15 : 1.1;
    fillLight.intensity = isDark ? 0.65 : 0.42;

    if (lastGridTheme !== theme) {
      lastGridTheme = theme;
      scene.remove(gridHelper);
      gridHelper.geometry.dispose();
      gridHelper.material.dispose();
      gridHelper = new THREE.GridHelper(90, 30, pal.gridMain, pal.gridSub);
      gridHelper.position.y = -0.35;
      gridHelper.material.transparent = true;
      gridHelper.material.opacity = isDark ? 0.42 : 0.35;
      scene.add(gridHelper);
    }

    const emissiveStrength = isDark ? 0.45 : 0;

    floorGroups.forEach((fg, idx) => {
      const isCurrent = idx === activeFloorIdx;
      const allSolid = viewMode === "stack" && stackShowAll;
      const visible = viewMode === "stack" || isCurrent;
      fg.visible = visible;
      const opacity = viewMode === "stack" && !allSolid && !isCurrent ? 0.24 : 1;
      const isTransparent = opacity < 0.99;
      const showLabels = allSolid || isCurrent;

      for (const arch of fg.userData.archItems) {
        const hex = pal[arch.kind] ?? pal.corridor;
        const colorObj = new THREE.Color(hex);
        const mat = arch.mesh.material;
        mat.color.copy(colorObj);
        mat.emissive.copy(colorObj);
        mat.emissiveIntensity = emissiveStrength;
        mat.opacity = opacity;
        if (mat.transparent !== isTransparent) {
          mat.transparent = isTransparent;
          mat.needsUpdate = true;
        }
        mat.depthWrite = !isTransparent;

        const h = getEffectiveArchHeight(arch);
        arch.mesh.scale.z = h;

        if (arch.edgeLines) {
          const edgeHex = pal[`${arch.kind}Edge`] ?? pal.corridorEdge;
          arch.edgeLines.material.color.setHex(edgeHex);
          arch.edgeLines.material.opacity = opacity * (isDark ? 0.85 : 0.65);
        }
        if (arch.labelMesh) {
          arch.labelMesh.visible = showLabels;
          arch.labelMesh.position.y = h + 0.04;
          if (showLabels) {
            updateLabelColor(arch.labelMesh, pal[`${arch.kind}Text`] ?? "#e2e8f0");
          }
        }
      }

      for (const entry of fg.userData.roomItems) {
        entry.mesh.visible = matchesSlot(entry.slot);
        const isHov = hoveredRoom === entry;
        const baseColor = new THREE.Color(getRoomColor(entry, pal));
        if (isHov && selectedRoom !== entry) {
          baseColor.offsetHSL(0, 0.05, isDark ? 0.1 : -0.05);
        }
        const mat = entry.mesh.material;
        mat.color.copy(baseColor);
        mat.emissive.copy(baseColor);
        mat.emissiveIntensity = isHov ? emissiveStrength + (isDark ? 0.12 : 0) : emissiveStrength;
        mat.opacity = opacity;
        if (mat.transparent !== isTransparent) {
          mat.transparent = isTransparent;
          mat.needsUpdate = true;
        }
        mat.depthWrite = !isTransparent;

        entry.edgeLines.material.color.setHex(getRoomEdgeColor(entry, pal));
        entry.edgeLines.material.opacity = opacity * (selectedRoom === entry ? 1 : (isDark ? 0.9 : 0.7));

        const h = getEffectiveRoomHeight(entry);
        entry.mesh.scale.z = h;
        entry.labelMesh.visible = showLabels && entry.mesh.visible;
        if (showLabels) {
          updateLabelColor(entry.labelMesh, getRoomLabelColor(entry, pal));
        }
      }
    });

    const platColor = new THREE.Color(pal.courtyardPlatform);
    for (const p of courtyardPlatforms) {
      p.mesh.material.color.copy(platColor);
      p.mesh.material.emissive.copy(platColor);
      p.mesh.material.emissiveIntensity = emissiveStrength;
      p.edgeLines.material.color.setHex(pal.courtyardPlatformEdge);
      p.edgeLines.material.opacity = isDark ? 0.9 : 0.78;
    }
    const slopeColor = new THREE.Color(pal.courtyardSlope);
    for (const r of courtyardRamps) {
      r.mesh.material.color.copy(slopeColor);
      r.mesh.material.emissive.copy(slopeColor);
      r.mesh.material.emissiveIntensity = emissiveStrength;
      r.edgeLines.material.color.setHex(pal.courtyardSlopeEdge);
      r.edgeLines.material.opacity = isDark ? 0.9 : 0.78;
    }
    syncCourtyardGeometry();
  }

  let camAnim = null;
  function animateCameraTo(targetPos, targetLookAt, duration = 520) {
    cancelIntroAnim();
    // Clear any residual OrbitControls damping inertia before camera flight
    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = prevDamping;
    camAnim = {
      startPos: camera.position.clone(),
      endPos: targetPos.clone(),
      startTarget: controls.target.clone(),
      endTarget: targetLookAt.clone(),
      startTime: performance.now(),
      duration,
    };
  }

  function getTopDownDistance() {
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const aspect = Math.max(0.6, camera.aspect || (WORLD_W / WORLD_D));
    const needForD = (WORLD_D * 1.06) / (2 * tanHalfV);
    const needForW = (WORLD_W * 1.06) / (2 * tanHalfV * aspect);
    return Math.max(52, needForD, needForW);
  }

  function start2DToIsoIntro(focusEntry = null) {
    camAnim = null;
    const isFocused = Boolean(focusEntry);
    const target = isFocused
      ? new THREE.Vector3(focusEntry.cx, 0.4, focusEntry.cz)
      : new THREE.Vector3(0, 0, 0);
    const topRadius = isFocused
      ? Math.max(20, getTopDownDistance() / 2.15)
      : getTopDownDistance();
    const endOffset = isFocused
      ? new THREE.Vector3(9, 12.6, 12)
      : new THREE.Vector3(34 * 0.68, 31, 34);
    const endRadius = endOffset.length();
    const endPhi = Math.acos(THREE.MathUtils.clamp(endOffset.y / endRadius, -1, 1));
    const endTheta = Math.atan2(endOffset.x, endOffset.z);

    introHeightFactor = 0.06;
    for (const fg of floorGroups) syncFloorHeights(fg);

    // Land immediately on 3D 俯視 2D (zero damping velocity)
    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.target.copy(target);
    camera.position.set(target.x, target.y + topRadius, target.z + 0.01);
    controls.update();
    controls.enableDamping = prevDamping;

    introAnim = {
      startTime: performance.now(),
      holdDuration: isFocused ? 180 : 260,
      sweepDuration: isFocused ? 1100 : 1350,
      target,
      startRadius: topRadius,
      endRadius,
      startPhi: 0.0002,
      endPhi,
      startTheta: 0,
      endTheta,
    };
  }

  function getTargetFloorY(idx) {
    if (viewMode === "single") return 0;
    let y = idx * EXPLODE_SPACING;
    if (stackShowAll && selectedRoom) {
      if (idx > selectedRoom.floorIdx) y += FOCUS_SPLIT_UP;
      else if (idx < selectedRoom.floorIdx) y -= FOCUS_SPLIT_DOWN;
    }
    return y;
  }

  function getFocusCenterY() {
    if (viewMode === "single") return 0;
    if (stackShowAll) return ((floorMaps.length - 1) * EXPLODE_SPACING) / 2;
    return activeFloorIdx * EXPLODE_SPACING;
  }

  function setPresetView(preset) {
    const cy = getFocusCenterY();
    const center = new THREE.Vector3(0, cy, 0);
    if (preset === "top") {
      const topH = viewMode === "stack" ? Math.max(60, getTopDownDistance() + 8) : getTopDownDistance();
      animateCameraTo(new THREE.Vector3(0, cy + topH, 0.01), center);
    } else if (preset === "front") {
      animateCameraTo(new THREE.Vector3(0, cy + 16, viewMode === "stack" ? 54 : 46), center);
    } else {
      const dist = viewMode === "stack" ? 48 : 34;
      const elev = viewMode === "stack" ? 28 : 31;
      animateCameraTo(new THREE.Vector3(dist * 0.68, cy + elev, dist), center);
    }
  }

  function returnToBuildingCenter(duration = 560) {
    const cy = getFocusCenterY();
    const center = new THREE.Vector3(0, cy, 0);
    const dir = camera.position.clone().sub(controls.target);
    const horizLenSq = dir.x * dir.x + dir.z * dir.z;
    const angle = horizLenSq > 0.01 ? Math.atan2(dir.x, dir.z) : Math.atan2(0.68, 1);
    const dist = viewMode === "stack" ? 48 : 34;
    const elev = viewMode === "stack" ? 28 : 31;
    const radius = dist * 1.21;
    const endPos = new THREE.Vector3(Math.sin(angle) * radius, cy + elev, Math.cos(angle) * radius);
    animateCameraTo(endPos, center, duration);
  }

  function focusCameraOnEntry(entry) {
    const floorY = getTargetFloorY(entry.floorIdx);
    const target = new THREE.Vector3(entry.cx, floorY + 0.4, entry.cz);
    const isPartedStack = viewMode === "stack" && stackShowAll;
    const camPos = isPartedStack
      ? new THREE.Vector3(entry.cx + 10.5, floorY + 8.5, entry.cz + 13.5)
      : new THREE.Vector3(entry.cx + 9, floorY + 13, entry.cz + 12);
    animateCameraTo(camPos, target, 540);
  }

  function emitState() {
    onStateChange?.({
      viewMode,
      stackShowAll,
      activeFloor: floorMaps[activeFloorIdx]?.floor || initialFloor,
      shadowsEnabled,
    });
  }

  let lastStageW = 0;
  let lastStageH = 0;
  let lastPixelRatio = 0;

  function syncRendererSize(force = false) {
    const w = stageEl.clientWidth;
    const h = stageEl.clientHeight;
    if (w <= 0 || h <= 0) return false;
    const dpr = renderer.getPixelRatio();
    if (!force && w === lastStageW && h === lastStageH && dpr === lastPixelRatio) {
      return false;
    }
    lastStageW = w;
    lastStageH = h;
    lastPixelRatio = dpr;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    return true;
  }

  function resize(force = false) {
    const changed = syncRendererSize(force);
    // Changing canvas width/height clears the WebGL drawing buffer immediately;
    // render synchronously before the browser paints to prevent blank-frame flicker.
    if (changed && isActive) {
      renderer.render(scene, camera);
    }
    return changed;
  }

  const resizeObserver = new ResizeObserver(() => {
    if (isActive) resize();
  });
  resizeObserver.observe(stageEl);

  // Raycasting hover & click
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downPos = { x: 0, y: 0 };

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.remove("visible");
  }

  function pickRoom(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const candidates = viewMode === "single"
      ? floorGroups[activeFloorIdx].userData.roomItems.map((r) => r.mesh)
      : interactiveMeshes;
    const hits = raycaster.intersectObjects(candidates.filter(mesh => mesh.visible), false);
    return hits.length ? hits[0].object.userData.roomEntry : null;
  }

  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!isActive) return;
    const entry = pickRoom(e.clientX, e.clientY);
    if (entry !== hoveredRoom) {
      hoveredRoom = entry;
      applyColorsAndOpacity();
    }
    if (entry && tooltipEl) {
      renderer.domElement.style.cursor = "pointer";
      const room = getRoomForSlot(entry.slot);
      const name = getRoomName(entry.slot, room);
      const typeTxt = translate(room ? room.room_type : entry.slot.default_type);
      const rect = stageEl.getBoundingClientRect();
      tooltipEl.replaceChildren();
      const titleSpan = document.createElement("strong");
      titleSpan.textContent = `${entry.floor} · ${name}`;
      const metaSpan = document.createElement("span");
      metaSpan.textContent = typeTxt;
      tooltipEl.append(titleSpan, metaSpan);
      tooltipEl.style.left = `${e.clientX - rect.left}px`;
      tooltipEl.style.top = `${e.clientY - rect.top}px`;
      tooltipEl.classList.add("visible");
    } else {
      renderer.domElement.style.cursor = "grab";
      hideTooltip();
    }
  });

  renderer.domElement.addEventListener("pointerleave", () => {
    if (hoveredRoom) {
      hoveredRoom = null;
      applyColorsAndOpacity();
    }
    hideTooltip();
  });

  renderer.domElement.addEventListener("pointerdown", (e) => {
    downPos = { x: e.clientX, y: e.clientY };
    camAnim = null;
    cancelIntroAnim();
  });

  renderer.domElement.addEventListener("wheel", () => {
    camAnim = null;
    cancelIntroAnim();
  }, { passive: true });

  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!isActive) return;
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 5) return;
    const entry = pickRoom(e.clientX, e.clientY);
    if (!entry) return;
    onRoomClick?.(entry.floor, entry.slot);
  });

  renderer.domElement.addEventListener("dblclick", (e) => {
    if (!isActive) return;
    if (pickRoom(e.clientX, e.clientY)) return;
    e.preventDefault();
    if (selectedRoom) {
      selectedRoom = null;
      applyColorsAndOpacity();
      emitState();
    }
    onEmptyDblClick?.();
    setPresetView("top");
  });

  function animate(now) {
    if (!isActive) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(animate);

    if (introAnim) {
      const elapsed = now - introAnim.startTime;
      const rawT = Math.max(0, Math.min(1, (elapsed - introAnim.holdDuration) / introAnim.sweepDuration));
      // Smooth cubic ease-in-out for orbital sweep from 俯視 2D -> 等角 3D
      const ease = rawT < 0.5
        ? 4 * rawT * rawT * rawT
        : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      const radius = THREE.MathUtils.lerp(introAnim.startRadius, introAnim.endRadius, ease);
      const phi = THREE.MathUtils.lerp(introAnim.startPhi, introAnim.endPhi, ease);
      const theta = THREE.MathUtils.lerp(introAnim.startTheta, introAnim.endTheta, ease);

      const sinPhi = Math.sin(phi);
      camera.position.set(
        introAnim.target.x + radius * sinPhi * Math.sin(theta),
        introAnim.target.y + radius * Math.cos(phi),
        introAnim.target.z + radius * sinPhi * Math.cos(theta)
      );
      controls.target.copy(introAnim.target);

      // Smoothly extrude rooms from flat 2D up to full 3D height as the camera tilts
      const heightT = Math.min(1, rawT / 0.78);
      const heightEase = 1 - Math.pow(1 - heightT, 3);
      introHeightFactor = 0.06 + 0.94 * heightEase;

      const activeFg = floorGroups[activeFloorIdx];
      if (activeFg) syncFloorHeights(activeFg);

      if (rawT >= 1) {
        introAnim = null;
        introHeightFactor = 1;
        for (const fg of floorGroups) syncFloorHeights(fg);
      }
    }

    floorGroups.forEach((fg, idx) => {
      const targetY = getTargetFloorY(idx);
      fg.position.y += (targetY - fg.position.y) * 0.14;

      for (const entry of fg.userData.roomItems) {
        const targetLift = selectedRoom === entry ? 0.22 : (hoveredRoom === entry ? 0.12 : 0);
        entry.hoverOffset += (targetLift - entry.hoverOffset) * 0.2;
        entry.mesh.position.y = 0.01 + entry.hoverOffset;
        const h = getEffectiveRoomHeight(entry);
        entry.labelMesh.position.y = 0.01 + entry.hoverOffset + h * 1.03 + 0.045;
      }
    });

    syncCourtyardGeometry();

    if (camAnim) {
      const t = Math.max(0, Math.min(1, (now - camAnim.startTime) / camAnim.duration));
      const ease = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, ease);
      controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, ease);
      if (t >= 1) camAnim = null;
    }

    if (introAnim || camAnim) {
      camera.lookAt(controls.target);
    } else {
      controls.update();
    }
    syncRendererSize();
    renderer.render(scene, camera);
  }

  // Initial sync
  applyColorsAndOpacity();
  setPresetView("iso");
  emitState();

  return {
    setActive(next) {
      const wasActive = isActive;
      isActive = Boolean(next);
      if (isActive) {
        resize();
        applyColorsAndOpacity();
        if (!wasActive) {
          // Snap floor positions cleanly on re-enter and start loop
          floorGroups.forEach((fg, idx) => {
            fg.position.y = getTargetFloorY(idx);
          });
          syncCourtyardGeometry();
        }
        if (!rafId) rafId = requestAnimationFrame(animate);
      } else {
        cancelIntroAnim();
        hideTooltip();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }
    },

    enterFrom2D(floorName, { focusSlotCode = null, selectedSlotCode = focusSlotCode } = {}) {
      const focusEntry = focusSlotCode ? (entryByCode.get(focusSlotCode) || null) : null;
      selectedRoom = selectedSlotCode ? (entryByCode.get(selectedSlotCode) || null) : null;
      if (focusEntry) {
        activeFloorIdx = focusEntry.floorIdx;
      } else {
        const idx = floorMaps.findIndex((f) => f.floor === floorName);
        if (idx >= 0) activeFloorIdx = idx;
      }
      viewMode = "single";
      stackShowAll = false;
      hoveredRoom = null;
      isActive = true;
      resize();
      floorGroups.forEach((fg) => {
        fg.position.y = 0;
      });
      applyColorsAndOpacity();
      start2DToIsoIntro(focusEntry);
      renderer.render(scene, camera);
      emitState();
      if (!rafId) rafId = requestAnimationFrame(animate);
    },

    setViewMode(mode) {
      cancelIntroAnim();
      viewMode = mode === "stack" ? "stack" : "single";
      stackShowAll = viewMode === "stack";
      applyColorsAndOpacity();
      if (selectedRoom) {
        focusCameraOnEntry(selectedRoom);
      } else {
        setPresetView("iso");
      }
      emitState();
    },

    selectAllFloors(moveCam = true, { recenter = false } = {}) {
      cancelIntroAnim();
      if (viewMode !== "stack") viewMode = "stack";
      stackShowAll = true;
      applyColorsAndOpacity();
      if (moveCam) {
        if (recenter) {
          returnToBuildingCenter(520);
        } else if (selectedRoom) {
          focusCameraOnEntry(selectedRoom);
        } else {
          const cy = getFocusCenterY();
          const offset = camera.position.clone().sub(controls.target);
          animateCameraTo(new THREE.Vector3(offset.x, cy + offset.y, offset.z), new THREE.Vector3(0, cy, 0), 420);
        }
      }
      emitState();
    },

    selectFloor(floorName, moveCam = true, { recenter = false } = {}) {
      cancelIntroAnim();
      const idx = floorMaps.findIndex((f) => f.floor === floorName);
      if (idx < 0) return;
      stackShowAll = false;
      activeFloorIdx = idx;
      applyColorsAndOpacity();
      if (moveCam) {
        if (recenter) {
          returnToBuildingCenter(520);
        } else {
          const cy = getTargetFloorY(idx);
          const offset = camera.position.clone().sub(controls.target);
          animateCameraTo(new THREE.Vector3(offset.x, cy + offset.y, offset.z), new THREE.Vector3(0, cy, 0), 420);
        }
      }
      emitState();
    },

    setSelectedSlot(code, { focusCamera = false, recenterIfCleared = false, syncFloor = false } = {}) {
      const prev = selectedRoom;
      const next = code ? (entryByCode.get(code) || null) : null;
      selectedRoom = next;
      if ((syncFloor || focusCamera) && next && !(viewMode === "stack" && stackShowAll) && next.floorIdx !== activeFloorIdx) {
        activeFloorIdx = next.floorIdx;
      }
      applyColorsAndOpacity();
      if (next && focusCamera && isActive) {
        focusCameraOnEntry(next);
      } else if (!next && prev && recenterIfCleared && isActive) {
        returnToBuildingCenter();
      }
      if (isActive) {
        emitState();
      }
    },

    setPresetView,

    setShadowsEnabled(enabled) {
      shadowsEnabled = Boolean(enabled);
      renderer.shadowMap.enabled = shadowsEnabled;
      dirLight.castShadow = shadowsEnabled;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, shadowsEnabled ? 2 : 1.25));
      resize(true);

      for (const fg of floorGroups) {
        for (const arch of fg.userData.archItems) {
          arch.mesh.castShadow = shadowsEnabled && arch.kind !== "corridor" && arch.kind !== "terrace" && arch.kind !== "entryApron";
          arch.mesh.receiveShadow = shadowsEnabled;
          arch.mesh.material.needsUpdate = true;
        }
        for (const entry of fg.userData.roomItems) {
          entry.mesh.castShadow = shadowsEnabled;
          entry.mesh.receiveShadow = shadowsEnabled;
          entry.mesh.material.needsUpdate = true;
        }
      }
      for (const p of courtyardPlatforms) {
        p.mesh.castShadow = shadowsEnabled;
        p.mesh.receiveShadow = shadowsEnabled;
        p.mesh.material.needsUpdate = true;
      }
      for (const r of courtyardRamps) {
        r.mesh.castShadow = shadowsEnabled;
        r.mesh.receiveShadow = shadowsEnabled;
        r.mesh.material.needsUpdate = true;
      }
      emitState();
    },

    setTheme(nextTheme) {
      theme = nextTheme === "dark" ? "dark" : "light";
      applyColorsAndOpacity();
    },

    refreshData() {
      hideTooltip();
      for (const fg of floorGroups) {
        for (const { label, labelMesh } of fg.userData.archItems) {
          if (!labelMesh) continue;
          const text = translate(label).slice(0, 6);
          if (text === labelMesh.userData.text) continue;
          labelMesh.userData.text = text;
          const color = labelMesh.userData.lastColor || "#ffffff";
          drawLabelCanvas(labelMesh.userData.canvas, text, color);
          labelMesh.material.map.needsUpdate = true;
        }
        for (const entry of fg.userData.roomItems) {
          entry.isFilled = Boolean(getRoomForSlot(entry.slot));
          entry.baseH = getRoomBaseHeight(entry.slot, entry.isFilled);
        }
      }
      applyColorsAndOpacity();
    },

    resize,

    getState() {
      return {
        viewMode,
        stackShowAll,
        activeFloor: floorMaps[activeFloorIdx]?.floor || initialFloor,
        shadowsEnabled,
      };
    },
  };
}
