// Public reference cities from Natural Earth 1:110m populated places.
// These are geographic landmarks only. Never populate this list from server data.
export const cities = [
  { name: "Apia", country: "Samoa", lat: -13.835715, lon: -171.768599 },
  { name: "Buenos Aires", country: "Argentina", lat: -34.610715, lon: -58.432513 },
  { name: "Cairo", country: "Egypt", lat: 30.051906, lon: 31.248022 },
  { name: "Cape Town", country: "South Africa", lat: -33.918065, lon: 18.433042 },
  { name: "Dakar", country: "Senegal", lat: 14.717778, lon: -17.475076 },
  { name: "Dubai", country: "United Arab Emirates", lat: 25.214912, lon: 55.286946 },
  { name: "London", country: "United Kingdom", lat: 51.501941, lon: -0.118668 },
  { name: "Los Angeles", country: "United States", lat: 34.049219, lon: -118.231986 },
  { name: "Mexico City", country: "Mexico", lat: 19.444388, lon: -99.132934 },
  { name: "Nairobi", country: "Kenya", lat: -1.281401, lon: 36.814711 },
  { name: "New Delhi", country: "India", lat: 28.600023, lon: 77.19998 },
  { name: "New York", country: "United States", lat: 40.721562, lon: -73.995718 },
  { name: "Ottawa", country: "Canada", lat: 45.418643, lon: -75.701961 },
  { name: "Reykjavík", country: "Iceland", lat: 64.143459, lon: -21.936546 },
  { name: "Rio de Janeiro", country: "Brazil", lat: -22.907308, lon: -43.212117 },
  { name: "Singapore", country: "Singapore", lat: 1.294979, lon: 103.853875 },
  { name: "Sydney", country: "Australia", lat: -33.871373, lon: 151.212548 },
  { name: "Tokyo", country: "Japan", lat: 35.686963, lon: 139.749462 },
  { name: "Vancouver", country: "Canada", lat: 49.275362, lon: -123.12359 },
  { name: "Wellington", country: "New Zealand", lat: -41.292068, lon: 174.777201 },
] as const;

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
  ["London", "New York"], ["London", "Cairo"], ["Dakar", "London"], ["Dakar", "Rio de Janeiro"],
  ["Cairo", "Nairobi"], ["Cairo", "Dubai"], ["Nairobi", "Cape Town"], ["Dubai", "New Delhi"],
  ["New Delhi", "Singapore"], ["Singapore", "Tokyo"], ["Singapore", "Sydney"],
  ["Tokyo", "Vancouver"], ["Sydney", "Wellington"], ["Wellington", "Apia"], ["Apia", "Los Angeles"],
  ["Los Angeles", "Vancouver"], ["Vancouver", "Ottawa"], ["Los Angeles", "Mexico City"],
  ["Mexico City", "New York"], ["New York", "Rio de Janeiro"], ["Rio de Janeiro", "Buenos Aires"],
  ["Ottawa", "Reykjavík"], ["Reykjavík", "London"],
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
