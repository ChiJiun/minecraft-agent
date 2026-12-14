/* global THREE */
// [Muse patch] 位置/視角插值緩衝 180ms（450ms 會滑行漂浮），DPR 上限降渲染負擔
global.THREE = require('three')
window.THREE = global.THREE
// three package.json sideEffects:false 會讓 webpack 丟掉這個 require，保留引用避免被 tree-shake
window.__museOrbitControlsModule = require('three/examples/js/controls/OrbitControls')

const { Viewer, Entity } = require('../viewer')

const io = require('socket.io-client')
const socket = io({
  path: window.location.pathname + 'socket.io',
  transports: ['websocket', 'polling']
})

let firstPositionUpdate = true
// [Muse patch] 視角本機瞬間切換：不 reload、不重連、不重載 chunk
let viewMode = (document.cookie.match(/muse_view=(first|third)/) || [])[1] || 'first'
window.__museViewMode = () => viewMode
window.__museDisconnect = () => { try { socket.disconnect() } catch {} }
window.__museToggleView = () => {
  viewMode = viewMode === 'first' ? 'third' : 'first'
  document.cookie = 'muse_view=' + viewMode + '; path=/; max-age=31536000; SameSite=Lax'
  if (viewMode === 'third') {
    if (!controls) controls = new THREE.OrbitControls(viewer.camera, renderer.domElement)
    if (lastAppliedPos) {
      controls.target.set(lastAppliedPos.x, lastAppliedPos.y, lastAppliedPos.z)
      // [Muse patch] 較近的初始距離減少切換 pop-in，並做防穿牆縮距
      viewer.camera.position.set(lastAppliedPos.x + 8, lastAppliedPos.y + 6, lastAppliedPos.z + 8)
      clampCameraToTerrain()
      controls.update()
    }
    firstPositionUpdate = false
  }
  window.dispatchEvent(new CustomEvent('muse-view-changed', { detail: viewMode }))
  return viewMode
}
const BUFFER_MS = 180
const posQueue = []

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25))
renderer.setSize(window.innerWidth, window.innerHeight)
document.body.appendChild(renderer.domElement)

const viewer = new Viewer(renderer)
// [Muse patch] 原版一致性：FOV 70（viewer 預設 75 會顯得廣角變形），near plane 0.05
viewer.camera.fov = 70
viewer.camera.near = 0.05
viewer.camera.updateProjectionMatrix()
let currentFov = 70
let lastSpeed = 0
window.__museCamInfo = () => ({ fov: viewer.camera.fov, near: viewer.camera.near, eyeHeight: 1.62, speed: lastSpeed, viewMode })
let controls = new THREE.OrbitControls(viewer.camera, renderer.domElement)
let botMesh = null
let lastAppliedPos = null

// [Muse patch] 第三人稱防穿牆：從目標往相機射線檢測地形 mesh，被擋就縮距
const camRaycaster = new THREE.Raycaster()
function clampCameraToTerrain () {
  if (!controls || !viewer.world || !viewer.world.sectionMeshs) return
  const target = controls.target
  const cam = viewer.camera.position
  const dir = new THREE.Vector3().subVectors(cam, target)
  const dist = dir.length()
  if (dist < 0.5) return
  dir.normalize()
  camRaycaster.set(target, dir)
  camRaycaster.far = dist
  if (viewer.world.material) viewer.world.material.side = THREE.DoubleSide
  const meshes = Object.values(viewer.world.sectionMeshs).filter(m => {
    const a = m.geometry && m.geometry.getAttribute('position')
    return a && a.count > 0
  })
  let hits = []
  try { hits = camRaycaster.intersectObjects(meshes, false) } catch {}
  if (hits.length && hits[0].distance < dist) {
    const safe = Math.max(1.2, hits[0].distance * 0.85)
    cam.copy(target).addScaledVector(dir, safe)
  }
  if (botMesh) botMesh.visible = cam.distanceTo(target) > 4
}

// [Muse patch] 地形真的可見才通知：bot 附近有足夠 section mesh 才算就緒
let terrainReadySent = false
let lastTerrainCount = -1
function checkTerrainReady () {
  if (terrainReadySent || !lastAppliedPos || !viewer.world || !viewer.world.sectionMeshs) return
  let near = 0
  let botSection = false
  for (const mesh of Object.values(viewer.world.sectionMeshs)) {
    const dx = mesh.position.x + 8 - lastAppliedPos.x
    const dz = mesh.position.z + 8 - lastAppliedPos.z
    if (dx * dx + dz * dz > 48 * 48) continue
    const posAttr = mesh.geometry && mesh.geometry.getAttribute('position')
    if (posAttr && posAttr.count > 0) {
      near++
      if (Math.abs(dx) <= 16 && Math.abs(dz) <= 16 &&
        Math.abs(mesh.position.y + 8 - lastAppliedPos.y) <= 24) botSection = true
    }
  }
  if (near !== lastTerrainCount) {
    lastTerrainCount = near
    window.dispatchEvent(new CustomEvent('muse-terrain-progress', { detail: near }))
  }
  const camNearBot = viewer.camera.position.distanceTo(
    new THREE.Vector3(lastAppliedPos.x, lastAppliedPos.y + 1.6, lastAppliedPos.z)) < 30
  if (near >= 3 && botSection && camNearBot) {
    terrainReadySent = true
    window.dispatchEvent(new CustomEvent('muse-terrain-ready', { detail: near }))
  }
}

function wrapLerp (a, b, t) {
  let d = (b - a) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return a + d * t
}

// [Muse patch] 走路晃動（view bobbing）與速度統計：扎實感而非漂浮
let bobPhase = 0
let bobAmp = 0
let lastBobPos = null
let lastBobTime = 0
const museStats = { packets: 0, appliedDist: 0, appliedTime: 0, maxSpeed: 0, bufferMs: BUFFER_MS }
window.__museStats = () => ({ ...museStats, avgSpeed: museStats.appliedTime > 0 ? museStats.appliedDist / museStats.appliedTime : 0 })

function applyPosition (pos, yaw, pitch, addMesh) {
  if (viewMode === 'first' && yaw !== undefined && pitch !== undefined) {
    if (controls) { controls.dispose(); controls = null }
    // 不用 viewer.setFirstPersonCamera：它每幀重啟 50ms tween 追趕目標，
    // 相機永遠到不了定位點，造成滯後滑行與漂浮感。直接定位到插值後位置。
    const now = performance.now()
    let bobY = 0
    let roll = 0
    if (lastBobPos && now > lastBobTime) {
      const dist = Math.hypot(pos.x - lastBobPos.x, pos.z - lastBobPos.z)
      const dt = (now - lastBobTime) / 1000
      const speed = dist / dt
      if (dist < 2) { // 傳送/重生跳躍不計入
        museStats.appliedDist += dist
        museStats.appliedTime += dt
        if (speed < 12) museStats.maxSpeed = Math.max(museStats.maxSpeed, speed)
        bobPhase += dist * (Math.PI * 2 / 2.2) // 每約 2.2 格一個步伐週期
      }
      lastSpeed = speed
      const targetAmp = Math.min(1, speed / 4.3) // 走路速度時全振幅
      bobAmp += (targetAmp - bobAmp) * Math.min(1, dt * 6)
      bobY = Math.sin(bobPhase) * 0.04 * bobAmp
      roll = Math.sin(bobPhase) * 0.008 * bobAmp
    }
    lastBobPos = pos
    lastBobTime = now
    // [Muse patch] 疾跑 FOV 變化（原版 dynamic FOV）：疾跑約 +10%，平滑過渡
    const targetFov = lastSpeed > 4.8 ? 77 : 70
    if (Math.abs(targetFov - currentFov) > 0.01) {
      currentFov += (targetFov - currentFov) * 0.12
      viewer.camera.fov = currentFov
      viewer.camera.updateProjectionMatrix()
    }
    viewer.camera.position.set(pos.x, pos.y + 1.62 + bobY, pos.z) // 眼睛高度 1.62
    viewer.camera.rotation.set(pitch, yaw, roll, 'ZYX')
    lastAppliedPos = pos
    return
  }
  if (pos.y > 0 && firstPositionUpdate) {
    controls.target.set(pos.x, pos.y, pos.z)
    viewer.camera.position.set(pos.x, pos.y + 20, pos.z + 20)
    controls.update()
    firstPositionUpdate = false
  } else if (!controls) {
    controls = new THREE.OrbitControls(viewer.camera, renderer.domElement)
    controls.target.set(pos.x, pos.y, pos.z)
    viewer.camera.position.set(pos.x + 14, pos.y + 12, pos.z + 14)
    controls.update()
  } else if (lastAppliedPos) {
    const dx = pos.x - lastAppliedPos.x
    const dy = pos.y - lastAppliedPos.y
    const dz = pos.z - lastAppliedPos.z
    controls.target.x += dx; controls.target.y += dy; controls.target.z += dz
    viewer.camera.position.x += dx; viewer.camera.position.y += dy; viewer.camera.position.z += dz
  }
  clampCameraToTerrain()
  lastAppliedPos = pos
  if (addMesh) {
    if (!botMesh) {
      try {
        botMesh = new Entity('1.16.4', 'player', viewer.scene).mesh
        viewer.scene.add(botMesh)
      } catch { botMesh = null }
    }
    botMesh.position.set(pos.x, pos.y, pos.z)
    if (yaw !== undefined) botMesh.rotation.y = yaw
  }
}

let firstFrameSent = false
function renderBuffered () {
  if (!posQueue.length) return
  if (!firstFrameSent) { firstFrameSent = true; window.dispatchEvent(new CustomEvent('muse-first-frame')) }
  const renderTime = performance.now() - BUFFER_MS
  while (posQueue.length > 2 && posQueue[1].t <= renderTime) posQueue.shift()
  const a = posQueue[0]
  const b = posQueue[1]
  if (!b || renderTime <= a.t) { applyPosition(a.pos, a.yaw, a.pitch, a.addMesh); return }
  const t = Math.min(1, Math.max(0, (renderTime - a.t) / Math.max(1, b.t - a.t)))
  const pos = {
    x: a.pos.x + (b.pos.x - a.pos.x) * t,
    y: a.pos.y + (b.pos.y - a.pos.y) * t,
    z: a.pos.z + (b.pos.z - a.pos.z) * t
  }
  const yaw = (a.yaw !== undefined && b.yaw !== undefined) ? wrapLerp(a.yaw, b.yaw, t) : b.yaw
  const pitch = (a.pitch !== undefined && b.pitch !== undefined) ? a.pitch + (b.pitch - a.pitch) * t : b.pitch
  applyPosition(pos, yaw, pitch, b.addMesh)
}

function animate () {
  window.requestAnimationFrame(animate)
  renderBuffered()
  checkTerrainReady()
  if (controls) controls.update()
  viewer.update()
  renderer.render(viewer.scene, viewer.camera)
}
animate()

window.addEventListener('resize', () => {
  viewer.camera.aspect = window.innerWidth / window.innerHeight
  viewer.camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

socket.on('version', (version) => {
  if (!viewer.setVersion(version)) return false
  firstPositionUpdate = true
  viewer.listen(socket)
  socket.on('position', ({ pos, addMesh, yaw, pitch }) => {
    museStats.packets++
    posQueue.push({ t: performance.now(), pos, yaw, pitch, addMesh })
    while (posQueue.length > 60) posQueue.shift()
  })
})
