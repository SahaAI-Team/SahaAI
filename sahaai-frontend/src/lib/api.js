import axios from "axios";

// In the Android app the page is served from the device, so this must be the server's
// real address (LAN IP or deployed URL), set at build time: VITE_API_URL=http://192.168.1.10/api/v1
export const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:3000/api/v1";

export const api = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // lets the refresh-token cookie ride along
});

// Kept outside React so the interceptor can read/write it without a re-render.
let accessToken = localStorage.getItem("sahaai_access_token") || null;

export function setAccessToken(token) {
  accessToken = token;
  if (token) {
    localStorage.setItem("sahaai_access_token", token);
  } else {
    localStorage.removeItem("sahaai_access_token");
  }
}

export function getAccessToken() {
  return accessToken;
}

// The refresh token is also kept locally: inside the Android app (a different origin from
// the API) the httpOnly SameSite cookie isn't sent, so it travels in the request body instead.
export function setRefreshToken(token) {
  try {
    if (token) localStorage.setItem("sahaai_refresh_token", token);
    else localStorage.removeItem("sahaai_refresh_token");
  } catch {
    // storage unavailable: the cookie (web) still works
  }
}
const getRefreshToken = () => {
  try {
    return localStorage.getItem("sahaai_refresh_token");
  } catch {
    return null;
  }
};

/** Exchanges the refresh token for a new access token (shared by axios and the chat stream). */
export async function refreshSession() {
  const refreshToken = getRefreshToken();
  const { data } = await api.post("/auth/refresh-token", refreshToken ? { refreshToken } : {});
  setAccessToken(data.data.accessToken);
  if (data.data.refreshToken) setRefreshToken(data.data.refreshToken);
  return data.data.accessToken;
}

api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// Single-flight refresh so simultaneous 401s don't each trigger their own refresh call.
let refreshPromise = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const isAuthRoute =
      original?.url?.includes("/auth/login") ||
      original?.url?.includes("/auth/register") ||
      original?.url?.includes("/auth/refresh-token");

    if (status === 401 && !original._retry && !isAuthRoute) {
      original._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = refreshSession().finally(() => {
            refreshPromise = null;
          });
        }
        const token = await refreshPromise;
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      } catch (refreshError) {
        setAccessToken(null);
        setRefreshToken(null);
        localStorage.removeItem("sahaai_user");
        window.location.assign("/login");
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  },
);

// Normalizes whatever the backend rejected with into a plain, readable string.
export function extractErrorMessage(error) {
  return (
    error?.response?.data?.message ||
    error?.message ||
    "Something went wrong. Please try again."
  );
}

export const SERVICE_TYPES = ["maid", "cook", "babysitter", "caregiver", "driver"];

// English labels (kept for non-React code). Screens use t(`service.${type}`) instead.
export const SERVICE_LABELS = {
  maid: "Maid",
  cook: "Cook",
  babysitter: "Babysitter",
  caregiver: "Caregiver",
  driver: "Driver",
};

export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const SLOT_PRESETS = {
  morning: { start: "07:00", end: "11:00" },
  afternoon: { start: "12:00", end: "16:00" },
  evening: { start: "17:00", end: "21:00" },
};
