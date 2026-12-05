# MeABeClick interface

The public site, booking flow and dashboards share one visual system. Start with white paper and ink for text. The display switch saves a charcoal dark theme. Use cobalt for primary actions and distinct accents to differentiate learning experiences. Use opaque cards for reading and comparison. Leave the surrounding space open so the notebook grid stays visible. Preserve solid surfaces for forms, dialogs and printable documents.

Use Heebo, Hebrew-first layout and logical spacing. Keep the action for the current task prominent. Student and parent pages lead with the next lesson or practice. Staff pages lead with actions, lessons and follow-up work. On narrow screens, put secondary details below the main task. Use the existing text labels for navigation and status.

- Build with the [shadcn/ui skill and registry](https://ui.shadcn.com/docs/skills) and the local Button and Card primitives. Use [Radix](https://www.radix-ui.com/primitives/docs/utilities/direction-provider) for interactive controls and the shared RTL provider. Keep [Recharts](https://recharts.github.io/en-US/api/ResponsiveContainer/) for data displays.
- Use [Vercel’s interface guidelines](https://vercel.com/design/guidelines) and [Impeccable](https://github.com/pbakaus/impeccable) to check hierarchy, input behavior and visual consistency. Use the project’s Playwright journeys to verify the actual screens.
- One decorative canvas sends a wave across the notebook grid from a tap and bends the grid on scroll. Reduced-motion settings keep the static grid. The canvas sits behind the content and leaves touch scrolling available.
- [React Aria](https://react-aria.adobe.com/), [Base UI](https://base-ui.com/react/overview/quick-start) and [coss ui](https://coss.com/ui) are references for interactions that the installed primitives do not cover. Keep a single component foundation for the same kind of control.
