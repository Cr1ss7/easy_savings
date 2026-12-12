import { SettingsNav } from "@/components/settings/settings-nav";
import { requireUser } from "@/lib/auth/session";

export default async function SettingsLayout({ children }: LayoutProps<"/configuracion">) {
  await requireUser();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <SettingsNav />
      {children}
    </div>
  );
}
