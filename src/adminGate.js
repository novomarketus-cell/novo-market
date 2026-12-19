// Decides what the admin page shows, from the signed-in user and their ID token claims.
export function adminGate(user, claims) {
  if (!user) return "signed_out";
  return claims?.admin === true ? "admin" : "not_admin";
}
