"use client"

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

interface AssessmentTypeData {
  type: string
  score: number
}

const readable = (type: string) => {
  const text = type.replaceAll("_", " ").toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export default function AssessmentTypeChart({ data }: { data: AssessmentTypeData[] }) {
  const rows = data.map((item) => ({ type: readable(item.type), score: item.score }))
  return (
    <div className="rounded-lg bg-white p-6 shadow">
      <h3 className="mb-4 text-lg font-semibold text-gray-900">Average score by assessment type</h3>
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={rows} layout="vertical" margin={{ right: 48 }}>
          <CartesianGrid horizontal={false} stroke="#eef0f3" />
          <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="type" width={92} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
          <Tooltip formatter={(value) => [`${value}%`, "Average"]} cursor={{ fill: "#f7f8fa" }} />
          <Bar dataKey="score" fill="#8b5cf6" maxBarSize={24} radius={[0, 4, 4, 0]}>
            <LabelList dataKey="score" position="right" formatter={(value) => `${value}%`} fill="#4f5664" fontSize={12} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
