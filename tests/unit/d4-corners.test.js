/**
 * The classic d4's corner numbers (render/dice-material.js D4_CORNERS, drawn by the engrave
 * shader): derived here from the d4's geometry, in core/chamfer.js's face frame (V towards the
 * face's first vertex, U = V x n), so the fixed table cannot drift from the shape.
 */
import { getShape } from '../../src/core/dice-shapes.js';
import { faceNormals, readTopFace } from '../../src/core/face-reader.js';
import { D4_CORNERS, cornerUniform } from '../../src/render/dice-material.js';
import { CORNER_AT, CORNER_SIZE } from '../../src/render/shaders/engrave.js';
import * as THREE from 'three';

const d4 = getShape('d4');
const vec = (a) => new THREE.Vector3(...a);

/** Per face: [corner vertex index, its UV angle] for each of its three corners. */
function corners(shape) {
  const N = faceNormals(shape);
  return shape.faces.map((f, i) => {
    const n = vec([N[i].x, N[i].y, N[i].z]);
    const c = f.reduce((s, vi) => s.add(vec(shape.vertices[vi])), new THREE.Vector3()).divideScalar(f.length);
    const v = vec(shape.vertices[f[0]]).sub(c);
    v.addScaledVector(n, -v.dot(n)).normalize();
    const u = new THREE.Vector3().crossVectors(v, n);
    return f.map((vi) => {
      const d = vec(shape.vertices[vi]).sub(c);
      return [vi, Math.atan2(d.dot(v), d.dot(u))];
    });
  });
}

test('each corner names the face opposite it, at UV angles 90, 210 and 330 degrees', () => {
  const derived = corners(d4).map((list) => {
    const out = [0, 0, 0];
    for (const [vi, a] of list) {
      const k = (((Math.round((a - Math.PI / 2) / ((2 * Math.PI) / 3)) % 3) + 3) % 3);
      out[k] = d4.faces.findIndex((g) => !g.includes(vi)) + 1;
    }
    return out;
  });
  expect(derived).toEqual(D4_CORNERS);
  // every corner sits exactly on its slot's angle, and a face shows the other three faces
  for (const list of corners(d4))
    for (const [, a] of list) {
      const t = (a - Math.PI / 2) / ((2 * Math.PI) / 3);
      expect(Math.abs(t - Math.round(t))).toBeLessThan(1e-9);
    }
  D4_CORNERS.forEach((c, f) => expect([...c].sort()).toEqual([1, 2, 3, 4].filter((x) => x !== f + 1)));
});

test('the top corner reads the result on every visible face', () => {
  const q = new THREE.Quaternion();
  const N = faceNormals(d4);
  for (let down = 0; down < 4; down++) {
    // rest face `down` on the table
    q.setFromUnitVectors(vec([N[down].x, N[down].y, N[down].z]), new THREE.Vector3(0, -1, 0));
    expect(readTopFace(d4, q)).toBe(down);
    const top = d4.vertices.findIndex((_, vi) => !d4.faces[down].includes(vi));
    corners(d4).forEach((list, f) => {
      if (f === down) return;
      const k = list.findIndex(([vi]) => vi === top);
      const slot = (((Math.round((list[k][1] - Math.PI / 2) / ((2 * Math.PI) / 3)) % 3) + 3) % 3);
      expect(D4_CORNERS[f][slot]).toBe(down + 1);
    });
  }
});

test('only the classic d4 gets corners; the digits fit inside the face', () => {
  expect(cornerUniform(d4).map((v) => v.toArray())).toEqual(D4_CORNERS);
  for (const type of ['d4crystal', 'd6', 'd8', 'd20'])
    expect(cornerUniform(getShape(type)).every((v) => v.x === 0 && v.y === 0 && v.z === 0)).toBe(true);
  // face inradius 1: a corner sits 2 from the centre; the ink (0.62 * size high) stays clear of it
  // and of the other two corners' digits
  const ink = 0.62 * CORNER_SIZE;
  expect(CORNER_AT + ink / 2).toBeLessThan(1.35);
  expect(CORNER_AT * Math.sqrt(3)).toBeGreaterThan(ink * 2);
});
