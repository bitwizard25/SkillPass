import {
  Activity,
  BadgeCheck,
  GraduationCap,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import { NavLink } from "react-router-dom";

const NAV_ITEMS = [
  { to: "/", end: true, label: "Mission Control", icon: Activity },
  { to: "/centre", end: false, label: "Training Centre", icon: UploadCloud },
  {
    to: "/governance",
    end: false,
    label: "Review & Governance",
    icon: ShieldCheck,
  },
  { to: "/verify", end: false, label: "Public Verify", icon: BadgeCheck },
  { to: "/candidate", end: false, label: "Candidate", icon: GraduationCap },
] as const;

export function SidebarNav() {
  return (
    <aside className="w-full shrink-0 border-b border-slate-200 bg-white lg:w-56 lg:border-r lg:border-b-0">
      <nav
        aria-label="Primary navigation"
        className="flex gap-1 overflow-x-auto p-2 lg:sticky lg:top-14 lg:flex-col lg:p-3"
      >
        <p className="hidden px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 lg:block">
          Workspace
        </p>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-indigo-50 text-indigo-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </aside>
  );
}
