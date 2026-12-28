/** 10 predefined (seeded) users. Ids are stable so links/filters survive restarts. */
export const USERS = Object.freeze([
  { id: 'u1', name: 'Aarav Sharma', email: 'aarav.sharma@example.com' },
  { id: 'u2', name: 'Diya Patel', email: 'diya.patel@example.com' },
  { id: 'u3', name: 'Rohan Verma', email: 'rohan.verma@example.com' },
  { id: 'u4', name: 'Ananya Iyer', email: 'ananya.iyer@example.com' },
  { id: 'u5', name: 'Kabir Singh', email: 'kabir.singh@example.com' },
  { id: 'u6', name: 'Meera Nair', email: 'meera.nair@example.com' },
  { id: 'u7', name: 'Arjun Reddy', email: 'arjun.reddy@example.com' },
  { id: 'u8', name: 'Ishita Bose', email: 'ishita.bose@example.com' },
  { id: 'u9', name: 'Vikram Joshi', email: 'vikram.joshi@example.com' },
  { id: 'u10', name: 'Sara Khan', email: 'sara.khan@example.com' },
].map(Object.freeze));

const byId = new Map(USERS.map((u) => [u.id, u]));

export function listUsers() {
  return USERS;
}

export function getUser(id) {
  return byId.get(id) ?? null;
}

export function userExists(id) {
  return byId.has(id);
}
