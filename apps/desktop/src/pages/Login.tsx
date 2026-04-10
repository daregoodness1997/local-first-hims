import { useState } from "react";
import { Link } from "react-router-dom";
import { login as apiLogin } from "../services/backend";
import { useAuth } from "../hooks/useAuth";
import "../styles/login.css";

function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await apiLogin({ username, password });
      await login(response.token, response.user);
    } catch (err) {
      if (err instanceof Error) {
        if (err.message.includes("401")) {
          setError("Invalid username or password");
        } else if (err.message.includes("Failed to fetch") || err.message.includes("abort")) {
          setError("Cannot connect to server. If you've logged in before, your session will be restored automatically.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Login failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <h1>HIMS</h1>
        <p className="subtitle">Hospital Information Management System</p>

        <form onSubmit={handleSubmit}>
          {error && <div className="login-error">{error}</div>}

          <label>
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
              autoComplete="username"
            />
          </label>

          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </label>

          <button type="submit" className="btn btn-primary" disabled={loading} style={{ width: "100%", justifyContent: "center" }}>
            {loading ? "Signing in…" : "Sign In"}
          </button>
        </form>

        <p style={{ marginTop: "1.5rem", fontSize: "0.85rem", textAlign: "center" }}>
          Don't have an account?{" "}
          <Link to="/signup" style={{ color: "var(--color-primary)" }}>Sign up</Link>
        </p>

        <p style={{ marginTop: "0.5rem", fontSize: "0.8rem", color: "var(--color-text-muted)", textAlign: "center" }}>
          Offline-first — sign in once, work offline anytime.
        </p>
      </div>
    </div>
  );
}

export default Login;
