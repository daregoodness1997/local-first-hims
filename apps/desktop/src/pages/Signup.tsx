import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { signup as apiSignup } from "../services/backend";
import { useAuth } from "../hooks/useAuth";
import "../styles/login.css";

function Signup() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    setLoading(true);

    try {
      const response = await apiSignup({
        username,
        password,
        full_name: fullName,
      });
      await login(response.token, response.user);
      navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message.includes("Failed to fetch") || err.message.includes("abort")) {
          setError("Cannot connect to server. Make sure the API server is running.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Sign up failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <h1>HIMS</h1>
        <p className="subtitle">Create your account</p>

        <form onSubmit={handleSubmit}>
          {error && <div className="login-error">{error}</div>}

          <label>
            Full Name
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              autoFocus
              autoComplete="name"
            />
          </label>

          <label>
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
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
              minLength={6}
              autoComplete="new-password"
            />
          </label>

          <label>
            Confirm Password
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
            />
          </label>

          <button type="submit" className="btn btn-primary" disabled={loading} style={{ width: "100%", justifyContent: "center" }}>
            {loading ? "Creating account…" : "Sign Up"}
          </button>
        </form>

        <p style={{ marginTop: "1.5rem", fontSize: "0.85rem", textAlign: "center" }}>
          Already have an account?{" "}
          <Link to="/" style={{ color: "var(--color-primary)" }}>Sign in</Link>
        </p>
      </div>
    </div>
  );
}

export default Signup;
