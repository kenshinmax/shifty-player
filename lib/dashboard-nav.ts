import {
  Building2,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  MessageSquare,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type DashboardSection =
  | "registration"
  | "financials"
  | "programs"
  | "communications"
  | "rosters"
  | "forms"
  | "organizations";

export type DashboardNavItem = {
  id: DashboardSection;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Shown to the platform admin only, not to org owners. */
  platformOnly?: boolean;
};

export const DASHBOARD_NAV: DashboardNavItem[] = [
  {
    id: "registration",
    label: "Registration",
    description: "Program overview, greetings, and registration insights.",
    icon: ClipboardList,
  },
  {
    id: "financials",
    label: "Financials",
    description: "Payment links, balances, and registration fees.",
    icon: Wallet,
  },
  {
    id: "programs",
    label: "Programs",
    description: "Programs, clinics, availability, and program rosters.",
    icon: CalendarDays,
  },
  {
    id: "communications",
    label: "Communications",
    description: "Messages, reminders, and family updates.",
    icon: MessageSquare,
  },
  {
    id: "rosters",
    label: "Rosters",
    description: "Registered players and roster management.",
    icon: Users,
  },
  {
    id: "forms",
    label: "Forms",
    description: "Medical and other forms uploaded by parents.",
    icon: FileCheck2,
  },
  {
    id: "organizations",
    label: "Organizations",
    description: "Create organizations and publish drafts.",
    icon: Building2,
    platformOnly: true,
  },
];
