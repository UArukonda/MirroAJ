import { useEffect, useState } from "react";
import { api } from "../sync";
const roles = ["viewer", "commenter", "editor"];
type Member = { id: string; name: string; role: string };
type Invite = { id: string; role: string };
export default function Access({ board }: { board: string }) {
  const [data, setData] = useState<{ members: Member[]; links: Invite[] }>({
    members: [],
    links: [],
  });
  const [role, setRole] = useState("viewer"),
    [message, setMessage] = useState("");
  const path = "boards/" + board + "/";
  async function refresh() {
    setData(await api(path + "access"));
  }
  useEffect(() => {
    refresh().catch((e) => setMessage(e.message));
  }, [board]);
  async function update(action: string, body: unknown) {
    try {
      await api(path + action, body);
      await refresh();
      setMessage("Access updated");
    } catch (e) {
      setMessage(String(e));
    }
  }
  async function copy(id: string) {
    const url = location.origin + "/#join=" + id;
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied");
    } catch {
      prompt("Copy invitation", url);
    }
  }
  const options = roles.map((r) => <option key={r}>{r}</option>);
  return (
    <>
      <h3>Share links</h3>
      <p>
        Anyone with a valid link can join again. Revoke old links before
        reducing access.
      </p>
      <header>
        <select
          aria-label="Invitation role"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          {options}
        </select>
        <button onClick={() => update("share", { role })}>Create link</button>
      </header>
      {data.links.map((link) => (
        <article key={link.id}>
          <header>
            <b>{link.role}</b>
            <button onClick={() => copy(link.id)}>Copy</button>
            <button onClick={() => update("revoke", { id: link.id })}>
              Revoke
            </button>
          </header>
        </article>
      ))}
      <p role="status">{message}</p>
      <h3>Members</h3>
      {data.members.map((member) => (
        <article key={member.id}>
          <b>{member.name}</b>
          {member.role === "owner" ? (
            <p>Owner</p>
          ) : (
            <header>
              <select
                aria-label={"Role for " + member.name}
                value={member.role}
                onChange={(e) =>
                  update("member", { id: member.id, role: e.target.value })
                }
              >
                {options}
              </select>
              <button
                onClick={() => {
                  if (confirm("Remove " + member.name + " from this board?"))
                    void update("member", { id: member.id, role: null });
                }}
              >
                Remove
              </button>
            </header>
          )}
        </article>
      ))}
    </>
  );
}
