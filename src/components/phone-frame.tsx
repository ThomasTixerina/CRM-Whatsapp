import { cn } from "@/lib/utils";

export function PhoneFrame({
  header,
  children,
  footer,
  className,
}: {
  header: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[380px] overflow-hidden rounded-[2rem] border border-black/10 bg-card shadow-xl",
        className,
      )}
    >
      <div className="flex items-center gap-3 bg-[#075E54] px-4 py-3 text-white">{header}</div>
      <div className="flex min-h-[440px] flex-col">
        <div className="bg-[#ECE5DD]/70 flex-1 space-y-2 overflow-y-auto p-4">{children}</div>
        {footer ? <div className="border-t bg-card p-3">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Bubble({
  side,
  time,
  children,
}: {
  side: "left" | "right";
  time?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "max-w-[78%] rounded-xl px-3 py-2 text-[13px] leading-snug shadow-sm",
        side === "left" ? "self-start rounded-bl-sm bg-white" : "self-end rounded-br-sm bg-[#DCF8C6]",
      )}
    >
      {children}
      {time ? <span className="text-muted-foreground mt-0.5 block text-right text-[10px]">{time}</span> : null}
    </div>
  );
}
