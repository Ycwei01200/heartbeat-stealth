// Phaser 3.90.0, src/math/angle/RotateTo.js
// Richard Davey, copyright 2013–2025 Phaser Studio Inc. (MIT)
// https://github.com/phaserjs/phaser/blob/v3.90.0/src/math/angle/RotateTo.js
// ES module adaptation with the upstream PI2 constant inlined.
const PI2 = Math.PI * 2;

export function rotateTo(currentAngle, targetAngle, step = 0.05) {
  const distance = Math.abs(targetAngle - currentAngle);
  if (distance <= step || distance >= PI2 - step) {
    return targetAngle;
  }
  if (distance > Math.PI) {
    targetAngle += targetAngle < currentAngle ? PI2 : -PI2;
  }
  return currentAngle + (targetAngle > currentAngle ? step : -step);
}
