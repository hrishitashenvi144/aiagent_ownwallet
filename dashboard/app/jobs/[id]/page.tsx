"use client";

import React from "react";
import { useParams } from "next/navigation";
import { ReportView } from "@/components/ReportView";

export default function JobReportAliasPage() {
  const params = useParams<{ id: string }>();
  const jobId = decodeURIComponent(params.id || "");
  return <ReportView jobId={jobId} />;
}
