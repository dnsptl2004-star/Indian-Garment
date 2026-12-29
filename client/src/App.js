import React, { useState, useEffect, useRef, useCallback, lazy, Suspense, Component } from "react";
import "./App.css";
import Dashboard from "./Dashboard";
import { authApi } from "./api";

const GOOGLE_CLIENT_ID = (process.env.REACT_APP_GOOGLE_CLIENT_ID || "").trim();
const preloadAdminDashboard = () => import("./AdminDashboard");
const AdminDashboard = lazy(preloadAdminDashboard);

const prefetchAdminData = () => {
  if (typeof window === "undefined") return;
  preloadAdminDashboard();
  const now = Date.now();
  if (
    window.__PREFETCH_ADMIN_BOOTSTRAP__ &&
    now - (window.__PREFETCH_ADMIN_BOOTSTRAP_AT__ || 0) < 10000
  ) {
    return;
  }
  window.__PREFETCH_ADMIN_BOOTSTRAP_AT__ = now;
  window.__PREFETCH_ADMIN_BOOTSTRAP__ = authApi
    .get("/admin/bootstrap")
    .then((r) => r.data)
    .catch(() => null);
};

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error) {
    console.error("App ErrorBoundary:", error);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px", background: "#faf9f6", textAlign: "center" }}>
          <div style={{ maxWidth: "420px", background: "#fff", padding: "32px 24px", borderRadius: "10px", border: "1px solid #e7e5e4" }}>
            <h2 style={{ fontFamily: "Playfair Display, Georgia, serif", margin: "0 0 10px" }}>Indian Fashion</h2>
            <p style={{ color: "#57534e", margin: "0 0 18px", fontSize: "0.92rem" }}>
              Something interrupted your session. Please reload to continue shopping seamlessly.
            </p>
            <button
              onClick={() => window.location.reload()}
              style={{ background: "#171717", color: "#fff", border: 0, padding: "11px 22px", borderRadius: "4px", fontWeight: 700, cursor: "pointer" }}
            >
              Reload Store
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
  });
  const [message, setMessage] = useState("");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [loading, setLoading] = useState(false);
  const [, setToken] = useState("");
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [adminViewMode, setAdminViewMode] = useState("admin"); // "admin" or "store"
  const googleBtnRef = useRef(null);
  const isCapacitorNative =
    typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());

  useEffect(() => {
    const storedUser = localStorage.getItem("user");
    const storedToken = localStorage.getItem("token");

    if (storedUser && storedToken) {
      try {
        const parsedUser = JSON.parse(storedUser);
        setUser(parsedUser);
        setToken(storedToken);
        setIsLoggedIn(true);
        if (parsedUser?.role === "admin") {
          prefetchAdminData();
        }
      } catch (e) {
        console.error("Failed to parse stored user", e);
      }
    }
  }, []);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const saveSession = useCallback((loggedUser, jwtToken) => {
    setUser(loggedUser);
    setToken(jwtToken);
    setIsLoggedIn(true);
    localStorage.setItem("user", JSON.stringify(loggedUser));
    localStorage.setItem("token", jwtToken);
    setShowAuthModal(false);
    if (loggedUser?.role === "admin") {
      prefetchAdminData();
    }
  }, []);

  const handleGoogleCredential = useCallback(
    async (response) => {
      if (!response?.credential) {
        setMessage("Error: Google did not return a sign-in token");
        return;
      }
      setLoading(true);
      setMessage("");
      try {
        const res = await authApi.post(`/auth/google`, {
          credential: response.credential,
        });
        setMessage(res.data.message || "Google Sign-In successful");
        saveSession(res.data.user, res.data.token);
      } catch (err) {
        setMessage("Error: " + (err.response?.data?.error || err.message));
      } finally {
        setLoading(false);
      }
    },
    [saveSession]
  );

  const handleNativeGoogleSignIn = useCallback(() => {
    if (!GOOGLE_CLIENT_ID) {
      setMessage(
        "Configure REACT_APP_GOOGLE_CLIENT_ID in client env and GOOGLE_CLIENT_ID on the server to activate Google Sign-In."
      );
      return;
    }
    const bridge = typeof window !== "undefined" ? window.AndroidGoogleAuth : null;
    if (!bridge || typeof bridge.signIn !== "function") {
      setMessage("Native Google Sign-In bridge is unavailable in this build. Please reinstall the latest APK.");
      return;
    }
    setLoading(true);
    setMessage("");
    window.__onNativeGoogleAuthResult = ({ idToken, error }) => {
      if (idToken) {
        handleGoogleCredential({ credential: idToken });
        return;
      }
      setLoading(false);
      if (error) {
        const lower = String(error).toLowerCase();
        if (lower.includes("[10]") || lower.includes("developer_error") || lower.includes("[16]") || lower.includes("reauth") || lower.includes("[12500]")) {
          setMessage(
            `Google Sign-In setup needed: ${error}. Publish OAuth consent screen in Google Cloud Console, or use Email Sign-In.`
          );
        } else if (!lower.includes("cancel")) {
          setMessage("Google Sign-In: " + error);
        }
      }
    };
    bridge.signIn(GOOGLE_CLIENT_ID);
  }, [handleGoogleCredential]);

  useEffect(() => {
    if (!showAuthModal || isCapacitorNative || !GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    const renderGoogleButton = () => {
      if (cancelled || !googleBtnRef.current) return false;
      const googleId = window.google?.accounts?.id;
      if (!googleId) return false;
      googleId.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
      });
      googleBtnRef.current.innerHTML = "";
      const width = Math.min(350, googleBtnRef.current.offsetWidth || 320);
      googleId.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        width,
        text: "continue_with",
        shape: "rectangular",
      });
      return true;
    };

    if (!renderGoogleButton()) {
      const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existingScript) {
        existingScript.addEventListener("load", renderGoogleButton, { once: true });
      } else {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.onload = renderGoogleButton;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [showAuthModal, isCapacitorNative, handleGoogleCredential]);

  const register = async () => {
    if (loading) return;

    if (!form.name || !form.email || !form.password) {
      setMessage("Error: Name, email, and password are required");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(form.email)) {
      setMessage("Error: Please enter a valid email address");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const res = await authApi.post(`/register`, {
        name: form.name,
        email: form.email,
        password: form.password,
      });

      setMessage(res.data.message || "Account created successfully!");
      saveSession(res.data.user, res.data.token);
    } catch (err) {
      setMessage("Error: " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const login = async () => {
    if (loading) return;

    if (!form.email || !form.password) {
      setMessage("Error: Email and password are required");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(form.email)) {
      setMessage("Error: Please enter a valid email address");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const res = await authApi.post(`/login`, {
        email: form.email,
        password: form.password,
      });

      setMessage(res.data.message || "Login successful");
      saveSession(res.data.user, res.data.token);
    } catch (err) {
      setMessage("Error: " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    setIsLoggedIn(false);
    setUser(null);
    setToken("");
    setForm({ name: "", email: "", password: "" });
    setMessage("");
    setAuthMode("login");
    setAdminViewMode("admin");
    localStorage.removeItem("user");
    localStorage.removeItem("token");
  };

  // If user is admin and in "admin" control panel mode
  if (isLoggedIn && user?.role === "admin" && adminViewMode === "admin") {
    return (
      <Suspense fallback={<div style={{ padding: "40px", textAlign: "center", fontWeight: 600 }}>Loading Admin Control Panel...</div>}>
        <AdminDashboard
          user={user}
          onLogout={logout}
          onSwitchToStore={() => setAdminViewMode("store")}
        />
      </Suspense>
    );
  }

  return (
    <>
      {/* Sticky Admin Preview Bar if logged in as Admin viewing Customer Storefront */}
      {isLoggedIn && user?.role === "admin" && (
        <div className="admin-live-preview-bar">
          <div className="admin-preview-inner">
            <span className="admin-preview-badge">
              <strong>Admin Preview Mode:</strong> Viewing live customer storefront. Product edits in Admin reflect here immediately.
            </span>
            <div className="admin-preview-btns">
              <button
                className="btn-return-admin"
                onClick={() => setAdminViewMode("admin")}
              >
                Back to Admin Control Panel
              </button>
              <button className="btn-logout-small" onClick={logout}>
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <Dashboard
        user={user || {}}
        onLogout={logout}
        onLogin={() => setShowAuthModal(true)}
        isAdmin={isLoggedIn && user?.role === "admin"}
        onReturnToAdmin={() => setAdminViewMode("admin")}
      />

      {showAuthModal && (
        <div
          className="auth-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Account authentication"
          onClick={() => setShowAuthModal(false)}
        >
          <div className="auth-modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="close-modal" aria-label="Close authentication modal" onClick={() => setShowAuthModal(false)}>
              ✕
            </button>

            <div className="auth-brand-row">
              <img
                src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                alt="Ramanlal Somachandas Patel - Indian Fashion"
                className="auth-brand-logo"
              />
            </div>

            <div className="auth-toggle">
              <button
                className={authMode === "login" ? "active" : ""}
                onClick={() => {
                  setAuthMode("login");
                  setMessage("");
                }}
              >
                Sign In
              </button>
              <button
                className={authMode === "register" ? "active" : ""}
                onClick={() => {
                  setAuthMode("register");
                  setMessage("");
                }}
              >
                Create Account
              </button>
            </div>

            <h2>{authMode === "login" ? "Welcome Back" : "Create Account"}</h2>
            <p className="auth-subtitle">
              {authMode === "login"
                ? "Sign in to track orders, manage your cart, and enjoy festive discounts."
                : "Create your account to unlock ethnic wear discounts and easy checkout."}
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (authMode === "login") login();
                else register();
              }}
            >
              {authMode === "register" && (
                <input
                  id="register-name"
                  name="name"
                  autoComplete="name"
                  placeholder="Full Name"
                  value={form.name}
                  onChange={handleChange}
                  className="input-field"
                />
              )}

              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="Email Address"
                value={form.email}
                onChange={handleChange}
                className="input-field"
              />

              <input
                id="auth-password"
                type="password"
                name="password"
                autoComplete={authMode === "login" ? "current-password" : "new-password"}
                placeholder="Password"
                value={form.password}
                onChange={handleChange}
                className="input-field"
              />

              <button
                type="submit"
                className="auth-btn primary"
                disabled={loading}
              >
                {loading
                  ? authMode === "login"
                    ? "Signing In..."
                    : "Creating Account..."
                  : authMode === "login"
                  ? "Sign In"
                  : "Create Account"}
              </button>
            </form>

            <div className="auth-divider">
              <span>or</span>
            </div>
            {!isCapacitorNative && GOOGLE_CLIENT_ID ? (
              <div ref={googleBtnRef} className="google-btn-slot" />
            ) : (
              <button
                type="button"
                className="google-fallback-btn"
                disabled={loading}
                onClick={() => {
                  if (isCapacitorNative) {
                    handleNativeGoogleSignIn();
                  } else {
                    setMessage(
                      "Configure REACT_APP_GOOGLE_CLIENT_ID in client env and GOOGLE_CLIENT_ID on the server to activate Google Sign-In."
                    );
                  }
                }}
              >
                <svg className="google-g-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
                  <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.4 7.3 24 12 24z" />
                  <path fill="#FBBC05" d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.2 0 10.1 0 12s.4 3.8 1.2 5.4l4-3.1z" />
                  <path fill="#EA4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.2 2.6 1.2 6.6l4 3.1c1-2.9 3.7-5 6.8-5z" />
                </svg>
                <span>Continue with Google</span>
              </button>
            )}

            <div className="auth-footer">
              {authMode === "login" ? (
                <p>
                  Don't have an Indian Fashion account?{" "}
                  <button
                    className="link-btn"
                    onClick={() => {
                      setAuthMode("register");
                      setMessage("");
                    }}
                  >
                    Join here
                  </button>
                </p>
              ) : (
                <p>
                  Already have an account?{" "}
                  <button
                    className="link-btn"
                    onClick={() => {
                      setAuthMode("login");
                      setMessage("");
                    }}
                  >
                    Sign in here
                  </button>
                </p>
              )}
            </div>

            {message && <p className="message">{message}</p>}
          </div>
        </div>
      )}
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

export default App;
