import Link from "next/link";
import { Sparkles } from "lucide-react";

export function BrandLogo({
  href = "/",
  inverted = false,
}: {
  href?: string;
  inverted?: boolean;
}) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-2.5 whitespace-nowrap"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 text-white shadow-sm shadow-orange-600/25 transition group-hover:scale-[1.03]">
        <Sparkles className="h-5 w-5" strokeWidth={2.2} />
      </span>
      <span
        className={`text-lg font-bold tracking-tight ${
          inverted ? "text-white" : "text-[#141413]"
        }`}
      >
        Twiggy <span className={inverted ? "text-orange-400" : "text-orange-600"}>Genie</span>
      </span>
    </Link>
  );
}
