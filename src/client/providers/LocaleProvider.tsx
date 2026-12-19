import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { Locale } from "../../shared/constants";
import { getLocale, setLocale } from "../paraglide/runtime.js";

interface LocaleContextValue {
	locale: Locale;
	version: number;
	setAppLocale: (next: Locale) => Promise<void>;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
	const [locale, setLocaleState] = useState<Locale>(() => getLocale());
	const [version, setVersion] = useState(0);

	useEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

	const setAppLocale = useCallback(async (next: Locale) => {
		if (next === getLocale()) return;
		await setLocale(next, { reload: false });
		document.documentElement.lang = next;
		setLocaleState(next);
		setVersion((v) => v + 1);
	}, []);

	return (
		<LocaleContext.Provider value={{ locale, version, setAppLocale }}>
			{children}
		</LocaleContext.Provider>
	);
}

export function useLocale(): LocaleContextValue {
	const ctx = useContext(LocaleContext);
	if (!ctx) {
		throw new Error("useLocale must be used inside LocaleProvider");
	}
	return ctx;
}
