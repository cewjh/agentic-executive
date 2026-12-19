import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { LocaleProvider } from "./providers/LocaleProvider";
import { ShellProvider } from "./providers/ShellProvider";
import { ThemeProvider } from "./providers/ThemeProvider";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
	throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
	<StrictMode>
		<ThemeProvider>
			<LocaleProvider>
				<ShellProvider>
					<App />
				</ShellProvider>
			</LocaleProvider>
		</ThemeProvider>
	</StrictMode>,
);
