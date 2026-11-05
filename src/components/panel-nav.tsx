"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Blocks,
  BookOpen,
  Bot,
  FlaskConical,
  Gauge,
  MessagesSquare,
  Radio,
  ScrollText,
  Settings,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Item = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  configOnly?: boolean;
  usersOnly?: boolean;
  testOnly?: boolean;
};

const items: Item[] = [
  { href: "/resumen", label: "Resumen", icon: Gauge },
  { href: "/comportamiento", label: "Comportamiento", icon: Bot, configOnly: true },
  { href: "/conocimiento", label: "Conocimiento", icon: BookOpen, configOnly: true },
  { href: "/integraciones", label: "Integraciones", icon: Blocks, configOnly: true },
  { href: "/canales", label: "Canales", icon: Radio, configOnly: true },
  { href: "/probar", label: "Probar", icon: FlaskConical, testOnly: true },
  { href: "/conversaciones", label: "Conversaciones", icon: MessagesSquare },
  { href: "/actividad", label: "Actividad", icon: ScrollText },
  { href: "/ajustes", label: "Ajustes", icon: Settings, configOnly: true },
  { href: "/ajustes/usuarios", label: "Usuarios", icon: Users, usersOnly: true },
];

export function PanelNav({
  canViewConfig,
  canManageUsers,
  canTest,
}: {
  canViewConfig: boolean;
  canManageUsers: boolean;
  canTest: boolean;
}) {
  const pathname = usePathname();
  const visible = items.filter((item) => {
    if (item.configOnly && !canViewConfig) return false;
    if (item.usersOnly && !canManageUsers) return false;
    if (item.testOnly && !canTest) return false;
    return true;
  });

  return (
    <nav className="flex flex-col gap-0.5 px-3">
      {visible.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
