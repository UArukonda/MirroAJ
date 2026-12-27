import Landing from "./components/Landing";
import {
  Layers,
  Eye,
  EyeOff,
  ArrowRight,
  LogOut,
  FolderPlus,
  Plus,
  Bell,
  RefreshCw,
  ArrowUpRight,
  LayoutDashboard,
} from "lucide-react";
import { useEffect, useState } from "react";
import Canvas from "./components/Canvas";
import { api, token } from "./sync";
type Board = { id: string; title: string; workspace: string; role: string };
type Me = {
  id: string;
  name: string;
  boards: Board[];
  spaces: { id: string; title: string }[];
  alerts: { id: string; board: string; obj: string; body: string }[];
};
const params = new URLSearchParams(location.hash.slice(1));
if (params.has("token")) {
  localStorage.setItem("token", params.get("token")!);
  params.delete("token");
  history.replaceState(null, "", location.pathname + "#" + params);
}
const authPage = new URLSearchParams(location.search).get("auth");
export default function App() {
  const [me, setMe] = useState<Me>(),
    [error, setError] = useState(""),
    [register, setRegister] = useState(authPage === "signup"),
    [showPassword, setShowPassword] = useState(false),
    [space, setSpace] = useState("");
  const board = location.pathname.split("/")[2];
  async function load() {
    if (params.has("join")) {
      const r = await api("join", { id: params.get("join") });
      location.replace("/boards/" + r.board);
      return;
    }
    const data = await api("me");
    if (authPage)
      history.replaceState(null, "", location.pathname + location.hash);
    setMe(data);
    localStorage.setItem("profile", JSON.stringify(data));
  }
  useEffect(() => {
    if (token())
      load().catch((e) => {
        if (!navigator.onLine)
          setMe(JSON.parse(localStorage.getItem("profile") || "null"));
        else setError(e.message);
      });
  }, []);
  useEffect(() => {
    if (!me || board) return;
    const interval = setInterval(() => {
      if (!document.hidden && navigator.onLine) void load().catch(() => {});
    }, 15000);
    return () => clearInterval(interval);
  }, [me?.id, board]);
  function logout() {
    void api("logout", {}).catch(() => {});
    localStorage.clear();
    location.href = "/";
  }
  if (!me && !token() && !authPage && !board && !params.has("join"))
    return <Landing />;
  if (!me)
    return (
      <main>
        <form
          className="login"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const b = Object.fromEntries(new FormData(e.currentTarget));
              const r = await api("auth", { ...b, register });
              localStorage.setItem("token", r.token);
              await load();
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          <a href="/" aria-label="Mirro homepage">
            <strong>
              <Layers /> Mirro
            </strong>
          </a>
          <h1>{register ? "Create your account" : "Welcome back"}</h1>
          <input
            required
            name="name"
            placeholder="Username"
            pattern="[a-zA-Z0-9_]{2,32}"
          />
          <div className="password-field">
            <input
              required
              type={showPassword ? "text" : "password"}
              name="password"
              aria-label="Password"
              autoComplete={register ? "new-password" : "current-password"}
              minLength={8}
              placeholder="Password · 8+ characters"
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((visible) => !visible)}
            >
              {showPassword ? <EyeOff /> : <Eye />}
            </button>
          </div>
          <button className="primary">
            {register ? "Create account" : "Sign in"}
            <ArrowRight />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowPassword(false);
              if (authPage)
                history.replaceState(
                  null,
                  "",
                  register ? "?auth=login" : "?auth=signup",
                );
              setRegister(!register);
            }}
          >
            {register ? "Already registered? Sign in" : "Create account"}
          </button>
          {error && (
            <p>
              {error} <a href="/">Home</a>
            </p>
          )}
        </form>
      </main>
    );
  const current = me.boards.find((b) => b.id === board);
  if (current) return <Canvas board={current} user={me.id} />;
  async function create(kind: string) {
    const title = prompt("Name your " + kind);
    if (!title) return;
    try {
      const r = await api(kind + "s", {
        title,
        space: space || me?.spaces[0]?.id,
      });
      if (r.board) location.href = "/boards/" + r.board;
      else {
        setSpace(r.space);
        await load();
      }
    } catch (e) {
      alert(e);
    }
  }
  return (
    <main>
      <section>
        <header>
          <a href="/" aria-label="Mirro homepage">
            <strong>
              <Layers /> Mirro
            </strong>
          </a>
          <span>{me.name}</span>
          <button onClick={logout}>
            <LogOut />
            Sign out
          </button>
        </header>
        <h1>
          <LayoutDashboard /> Your boards
        </h1>
        {board && <p>Board unavailable. Ask its owner for a share link.</p>}
        <header>
          <select value={space} onChange={(e) => setSpace(e.target.value)}>
            {me.spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <button onClick={() => create("space")}>
            <FolderPlus />
            New workspace
          </button>
          <button className="primary" onClick={() => create("board")}>
            <Plus /> New board
          </button>
        </header>
        <div className="cards">
          {me.boards.map((b) => (
            <a key={b.id} href={"/boards/" + b.id}>
              <div className="cover">
                <Layers />
                <ArrowUpRight />
              </div>
              <small>
                {b.workspace} · {b.role}
              </small>
              <h2>{b.title}</h2>
            </a>
          ))}
        </div>
        <header>
          <h2>
            <Bell /> Notifications ({me.alerts.length})
          </h2>
          <button onClick={() => load()}>
            <RefreshCw />
            Refresh
          </button>
        </header>
        {!me.alerts.length && <p>No new notifications.</p>}
        {me.alerts.map((a) => (
          <p key={a.id}>
            <a href={"/boards/" + a.board + "#obj=" + a.obj}>{a.body}</a>
            <button
              onClick={async () => {
                await api("alerts/" + a.id + "/dismiss", {});
                await load();
              }}
            >
              Dismiss
            </button>
          </p>
        ))}
      </section>
    </main>
  );
}
