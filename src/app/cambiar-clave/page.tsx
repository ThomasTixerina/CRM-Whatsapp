import { redirect } from "next/navigation";
import { requireSession } from "@/server/auth";
import { ChangePasswordForm } from "./change-password-form";

export default async function CambiarClavePage() {
  const user = await requireSession();
  if (!user.mustChangePassword) redirect("/resumen");
  return (
    <main className="bg-muted/40 flex min-h-screen flex-col items-center justify-center px-6">
      <ChangePasswordForm />
    </main>
  );
}
