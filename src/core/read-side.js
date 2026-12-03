/**
 * The read side of a die and its clearance: what the physics worker's face readers need
 * (physics/readers.js) to tell a cocked die from a flat one. physical-read.js re-exports these.
 */
import * as THREE from 'three';
import { faceNormals, rank } from './face-reader.js';

const _n = new THREE.Vector3();

// A resting d16 has two equally-up kites (gap 0), so it is read from below (H-1).
export const isD16 = (shape) => shape.type === 'd16';
/** The read side: -1 (the face on the table) for the d4 and the d16, else +1. */
export const readSign = (shape) => (shape.readMode === 'down' || isD16(shape) ? -1 : 1);

/**
 * Gap between the best and second-best read normal at pose q, on the read side, among readFaces
 * when given. A coin: its cap normal's |y|.
 */
export function topFaceClearance(shape, q) {
  const [, b, s] = rank(shape, q, readSign(shape));
  return shape.kind === 'coin' ? b : b - s;
}

const gaps = new WeakMap();
/** Smallest clearance over the shape's restable faces, each lying on the table (cached). */
export function flatGap(shape) {
  if (!gaps.has(shape)) {
    const down = new THREE.Vector3(0, -1, 0);
    const N = faceNormals(shape);
    const ids = shape.readFaces ?? N.map((_, i) => i);
    const q = new THREE.Quaternion();
    gaps.set(
      shape,
      Math.min(...ids.map((i) => topFaceClearance(shape, q.setFromUnitVectors(_n.copy(N[i]), down)))),
    );
  }
  return gaps.get(shape);
}

