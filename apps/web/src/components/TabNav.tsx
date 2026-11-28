import { NavLink } from "react-router-dom";

const TABS = [
  { to: "/", end: true, label: "Training Centre" },
  { to: "/officer", end: false, label: "Officer / Quality / State" },
  { to: "/candidate", end: false, label: "Candidate" },
  { to: "/verify", end: false, label: "Public Verify" },
  { to: "/chaos", end: false, label: "Chaos & Trace" },
] as const;

export function TabNav() {
  return (
    <nav className="border-b border-rule bg-manila/60" aria-label="Primary">
      <ul className="mx-auto flex max-w-6xl flex-wrap gap-1 px-4 py-2 sm:px-6">
        {TABS.map((tab) => (
          <li key={tab.to}>
            <NavLink
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `block rounded-sm px-3 py-2 text-sm font-semibold ${
                  isActive
                    ? "bg-ink text-field"
                    : "text-ink hover:bg-field"
                }`
              }
            >
              {tab.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
