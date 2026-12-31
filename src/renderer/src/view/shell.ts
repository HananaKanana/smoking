import * as THREE from 'three'

/** 圆角矩形一圈上的点；s 是走过的长度。从背面中间出发，经左侧、正面、右侧回到背面。 */
function outline(width: number, depth: number, radius: number): { x: number; z: number; nx: number; nz: number; s: number }[] {
  const steps = 8
  const cx = width / 2 - radius
  const cz = depth / 2 - radius
  const points = [{ x: 0, z: -depth / 2, nx: 0, nz: -1, s: 0 }]
  const corners = [[-cx, -cz], [-cx, cz], [cx, cz], [cx, -cz]]
  corners.forEach(([x, z], k) => {
    for (let i = 0; i <= steps; i++) {
      const angle = -(Math.PI / 2) * (1 + k + i / steps)
      const nx = Math.cos(angle)
      const nz = Math.sin(angle)
      points.push({ x: x + nx * radius, z: z + nz * radius, nx, nz, s: 0 })
    }
  })
  points.push({ x: 0, z: -depth / 2, nx: 0, nz: -1, s: 0 })
  for (let i = 1; i < points.length; i++) {
    points[i].s = points[i - 1].s + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
  }
  return points
}

/**
 * 圆角盒子的一圈侧壁，贴图绕一整圈，正面在贴图正中。
 * rows 从下到上：[高度, 往里收多少, 法线朝上的分量]，用来做倒角和盒口厚度。
 */
export function wrap(width: number, depth: number, radius: number, rows: [number, number, number][]): THREE.BufferGeometry {
  const ring = outline(width, depth, radius)
  const total = ring[ring.length - 1].s
  const bottom = rows[0][0]
  const height = rows[rows.length - 1][0] - bottom
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  rows.forEach(([y, inset, up], row) => {
    const flat = Math.sqrt(1 - up * up)
    ring.forEach(({ x, z, nx, nz, s }, i) => {
      positions.push(x - nx * inset, y, z - nz * inset)
      normals.push(nx * flat, up, nz * flat)
      uvs.push(s / total, (y - bottom) / height)
      if (row === 0 || i === 0) return
      const c = row * ring.length + i
      const b = c - ring.length
      index.push(b - 1, b, c, b - 1, c, c - 1)
    })
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  return geometry
}

/** 圆角矩形的一片，朝上。 */
export function cap(width: number, depth: number, radius: number, y: number): THREE.BufferGeometry {
  const ring = outline(width, depth, radius)
  const positions = [0, y, 0]
  const uvs = [0.5, 0.5]
  const index: number[] = []
  ring.forEach(({ x, z }, i) => {
    positions.push(x, y, z)
    uvs.push(x / width + 0.5, 0.5 - z / depth)
    if (i > 0) index.push(0, i, i + 1)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  return geometry
}
