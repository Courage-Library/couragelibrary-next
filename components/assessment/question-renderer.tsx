"use client";

import React from "react";
import { Sparkles } from "lucide-react";
import { QuestionImage } from "@/components/questions/question-image";
import { figureAlt } from "@/lib/images/question-image";
import { UnderlineText } from "@/components/questions/underline-text";

interface QuestionRendererProps {
  questionNumber: number;
  totalQuestions?: number;
  questionText: string;
  questionImageUrl?: string | null;
  marks: number;
  negativeMark: number;
  sectionName?: string;
  pyqInfo?: string | null;
}

export function QuestionRenderer({
  questionNumber,
  totalQuestions,
  questionText,
  questionImageUrl,
  marks,
  negativeMark,
  sectionName,
  pyqInfo,
}: QuestionRendererProps) {
  return (
    <div className="space-y-4">
      {/* Header bar with Q number, section, PYQ and mark indicators */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100" data-qhead="">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-primary-700 text-white font-black text-xs flex items-center justify-center shadow-xs">
            Q{questionNumber}
          </span>
          {totalQuestions && (
            <span className="text-xs font-semibold text-fg-secondary">
              of {totalQuestions}
            </span>
          )}
          {sectionName && (
            <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
              {sectionName}
            </span>
          )}
          {pyqInfo && (
            <span className="text-[10px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-md flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-purple-600" />
              {pyqInfo}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs font-bold">
          <span className="text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200/80">
            +{marks.toFixed(1)}
          </span>
          <span className="text-red-700 bg-red-50 px-2.5 py-1 rounded-lg border border-red-200/80">
            -{negativeMark.toFixed(2)}
          </span>
        </div>
      </div>

      {/* Question Text */}
      <div className="text-sm sm:text-base text-slate-900 leading-relaxed font-semibold whitespace-pre-wrap py-1">
        <UnderlineText text={questionText} />
      </div>

      {/* BULK-IMPORT-IMAGES: the question on screen now, so it loads at once */}
      <QuestionImage key={questionImageUrl ?? "none"} src={questionImageUrl} alt={figureAlt(questionNumber)} eager />
    </div>
  );
}