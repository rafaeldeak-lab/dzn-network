import { cities } from "../../lib/server-map";
export { cities };

export type Location = { lat: number; lon: number };
export type Point = { x: number; y: number; z: number };
export const radians = Math.PI / 180;
export const wrap = (angle: number) => ((angle % 360 + 540) % 360) - 180;

// Right-handed Earth coordinates. +X is Greenwich on the equator, +Z is north.
// The exact same camera basis is passed to the fragment shader for the inverse.
export function surface({ lat, lon }: Location): Point {
  const a = lat * radians;
  const b = lon * radians;
  return { x: Math.cos(a) * Math.cos(b), y: Math.cos(a) * Math.sin(b), z: Math.sin(a) };
}

export function camera(center: Location) {
  const forward = surface(center);
  const east = { x: -Math.sin(center.lon * radians), y: Math.cos(center.lon * radians), z: 0 };
  const north = { x: -forward.z * east.y, y: forward.z * east.x, z: Math.cos(center.lat * radians) };
  return { east, north, forward };
}

const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z;

export function project(point: Point, basis: ReturnType<typeof camera>) {
  return { x: dot(point, basis.east), y: -dot(point, basis.north), z: dot(point, basis.forward) };
}

type City = typeof cities[number]["name"];
const routes: [City, City][] = [
  ["London", "New York"], ["London", "Frankfurt"], ["Frankfurt", "Singapore"],
  ["Singapore", "Tokyo"], ["Singapore", "Sydney"], ["Tokyo", "Sydney"],
  ["Tokyo", "Los Angeles"], ["Los Angeles", "New York"], ["New York", "Miami"],
  ["Miami", "São Paulo"], ["São Paulo", "London"], ["Miami", "Los Angeles"],
];

// Spherical interpolation follows the short route even across the date line.
// The illustrative arcs rise off the surface only between their endpoints.
export function arc(start: Point, end: Point, t: number): Point {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(start, end))));
  if (angle < 1e-6) return start;
  const height = 1 + Math.sin(t * Math.PI) * angle * 0.09;
  const a = height * Math.sin((1 - t) * angle) / Math.sin(angle);
  const b = height * Math.sin(t * angle) / Math.sin(angle);
  return { x: start.x * a + end.x * b, y: start.y * a + end.y * b, z: start.z * a + end.z * b };
}

export const anchors = cities.map(surface);
const anchor = (name: City) => anchors[cities.findIndex((city) => city.name === name)];
export const paths = routes.map(([start, end]) => {
  const a = anchor(start), b = anchor(end);
  return Array.from({ length: 65 }, (_, i) => arc(a, b, i / 64));
});
