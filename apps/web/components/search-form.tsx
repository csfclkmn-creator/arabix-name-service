"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SearchForm({
  initial = "",
  size = "large",
  placeholder = "doctor.arabix",
  autoFocus = false,
}: {
  initial?: string;
  size?: "large" | "small";
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initial);

  return (
    <form
      className="search-shell"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = value.trim();
        if (trimmed.length === 0) return;
        router.push(`/search?name=${encodeURIComponent(trimmed)}`);
      }}
      role="search"
    >
      <label className="sr-only" htmlFor="domain-search">
        ابحث عن اسم .arabix
      </label>
      <input
        id="domain-search"
        className="input mono"
        style={size === "small" ? undefined : { fontSize: "1.05rem" }}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus={autoFocus}
        dir="ltr"
      />
      <button type="submit" className="btn btn-primary">
        بحث
      </button>
    </form>
  );
}
