// Decides what the admin page shows, from the signed-in user and their ID token claims.
export function adminGate(user, claims) {
  if (!user) return "signed_out";
  return claims?.admin === true ? "admin" : "not_admin";
}

// Maps a Firebase sign-in error code to the message the login card shows.
export function loginErrorMessage(code) {
  if (code === "auth/network-request-failed") return "인터넷 연결을 확인하고 다시 시도해 주세요";
  if (code === "auth/too-many-requests") return "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요";
  return "이메일 또는 비밀번호가 틀렸습니다";
}
