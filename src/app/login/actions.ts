"use server";

import { redirect } from "next/navigation";
import {
  clearLoginAttempts,
  currentIp,
  loginBlockedFor,
  loginWithPassword,
  registerFailedLogin,
} from "@/server/auth";

export type LoginState = { error?: string };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const ip = await currentIp();
  const blocked = loginBlockedFor(ip);
  if (blocked > 0) {
    return { error: `Demasiados intentos fallidos. Espera ${Math.ceil(blocked / 60)} minuto(s).` };
  }
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!email.includes("@") || password.length === 0) {
    return { error: "Escribe tu correo y tu contraseña." };
  }
  const result = await loginWithPassword(email, password);
  if (!result.ok) {
    registerFailedLogin(ip);
    return { error: result.error };
  }
  clearLoginAttempts(ip);
  if (result.mustChange) redirect("/cambiar-clave");
  redirect(result.hasAccess ? "/resumen" : "/solicitar-acceso");
}
