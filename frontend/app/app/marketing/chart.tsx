"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatAgorot } from "../../../../src/lib/plans";
import type { MarketingDay } from "../../../../src/lib/frontend-tutor-contract";

export const shortDate = (date: string) => `${Number(date.slice(8))}.${Number(date.slice(5, 7))}`;
const axes = {
  tick: { fill: "var(--muted-foreground)", fontSize: 12 },
  axisLine: false,
  tickLine: false,
};

export function MarketingChart({ data, mode }: { data: MarketingDay[]; mode: "activity" | "payment" }) {
  return (
    <div className="h-64 w-full min-w-0" dir="ltr" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        {mode === "activity" ? (
          <LineChart data={data} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis {...axes} dataKey="date" tickFormatter={shortDate} minTickGap={24} />
            <YAxis {...axes} width={32} allowDecimals={false} />
            <Tooltip contentStyle={{ background: "var(--card)", color: "var(--foreground)" }} labelFormatter={label => typeof label === "string" ? shortDate(label) : label} />
            <Line dataKey="visitors" name="מבקרים יומיים" stroke="var(--primary)" dot={false} strokeWidth={2} isAnimationActive={false} />
            <Line dataKey="bookings" name="הזמנות" stroke="var(--chart-secondary)" dot={false} strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false} />
          </LineChart>
        ) : (
          <BarChart data={data} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis {...axes} dataKey="date" tickFormatter={shortDate} minTickGap={24} />
            <YAxis {...axes} width={52} tickFormatter={value => String(value / 100)} />
            <Tooltip contentStyle={{ background: "var(--card)", color: "var(--foreground)" }} labelFormatter={label => typeof label === "string" ? shortDate(label) : label} formatter={value => formatAgorot(Number(value))} />
            <Bar dataKey="paidAgorot" name="שולם" fill="var(--chart-positive)" isAnimationActive={false} />
            <Bar dataKey="owedAgorot" name="לתשלום" fill="var(--chart-secondary)" isAnimationActive={false} />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
