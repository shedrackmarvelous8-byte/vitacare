import { AlertTriangle, CheckCircle2, HelpCircle, Sparkles } from 'lucide-react';
import type { ExtractedDocumentMarker, MedicalDocumentAiAnalysis } from '../types/vitecare';

interface DocumentAnalysisPanelProps {
  analysis: MedicalDocumentAiAnalysis;
}

function flagStyle(flag: ExtractedDocumentMarker['flag']): { label: string; className: string } {
  switch (flag) {
    case 'high':
      return {
        label: 'Above printed range',
        className: 'bg-[#FBE8E8] text-[#8E2416] border-[#F0C6C6]',
      };
    case 'low':
      return {
        label: 'Below printed range',
        className: 'bg-[#FBE8E8] text-[#8E2416] border-[#F0C6C6]',
      };
    case 'borderline':
      return {
        label: 'Borderline',
        className: 'bg-[#FCE9D9] text-[#9B2F21] border-[#EBC6C6]',
      };
    case 'within-range':
      return {
        label: 'Within printed range',
        className: 'bg-[#F7EEDC] text-[#2A1F1D] border-[#EFE1DA]',
      };
    case 'unreadable':
      return {
        label: 'Unclear / unreadable',
        className: 'bg-[#FBE8E8] text-[#8E2416] border-[#F0C6C6]',
      };
    default:
      return {
        label: 'Range not printed',
        className: 'bg-[#FFF9F6] text-[#5C4B47] border-[#EFE1DA]',
      };
  }
}

export function DocumentAnalysisPanel({ analysis }: DocumentAnalysisPanelProps) {
  return (
    <div className="rounded-2xl bg-[#FFF9F6] border border-[#E5D5CD] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
          <h4 className="text-[15px] font-bold text-[#2A1F1D]">
            AI Document Explanation · {analysis.documentType}
          </h4>
        </div>
        <span
          className={`text-[12px] font-semibold px-2.5 py-1 rounded-lg border ${
            analysis.readabilityStatus === 'clear'
              ? 'bg-[#F7EEDC] text-[#2A1F1D] border-[#EFE1DA]'
              : 'bg-[#FBE8E8] text-[#8E2416] border-[#F0C6C6]'
          }`}
        >
          Readability: {analysis.readabilityStatus}
        </span>
      </div>

      {analysis.needsClearerUpload && (
        <div
          role="status"
          className="rounded-xl bg-[#FBE8E8] border border-[#F0C6C6] p-3 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-[#B33524] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[13px] text-[#5C2620]">
            Parts of this document were unclear, cropped, or unreadable. Consider uploading a sharper photo or complete PDF page before relying on specific values.
          </p>
        </div>
      )}

      <p className="text-[14px] text-[#2A1F1D] leading-relaxed">{analysis.readableSummary}</p>

      {analysis.extractedMarkers.length > 0 && (
        <div className="space-y-2">
          <h5 className="text-[13px] font-bold uppercase tracking-wide text-[#5C4B47]">
            Detected Values &amp; Printed Ranges
          </h5>
          <div className="space-y-2">
            {analysis.extractedMarkers.map((marker, idx) => {
              const badge = flagStyle(marker.flag);
              return (
                <div
                  key={`${marker.testName}-${idx}`}
                  className="rounded-xl bg-white border border-[#EFE1DA] p-3 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[14px] font-bold text-[#2A1F1D]">
                      {marker.testName}:{' '}
                      <span className="text-[#C44736] tabular-nums">
                        {marker.measuredValue}
                        {marker.unit ? ` ${marker.unit}` : ''}
                      </span>
                    </p>
                    <span
                      className={`text-[12px] font-semibold px-2 py-0.5 rounded-md border ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#7D6B67] tabular-nums">
                    Printed reference range:{' '}
                    {marker.suppliedReferenceRange || 'Not stated on document'}
                  </p>
                  {marker.plainExplanation && (
                    <p className="text-[13px] text-[#5C4B47]">{marker.plainExplanation}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {analysis.flaggedFindings.length > 0 && (
        <div className="rounded-xl bg-[#FCE9D9]/55 border border-[#EFE1DA] p-3 space-y-1.5">
          <h5 className="text-[13px] font-bold text-[#9B2F21]">Key Points Highlighted</h5>
          <ul className="list-disc pl-5 space-y-1 text-[13px] text-[#2A1F1D]">
            {analysis.flaggedFindings.map((finding) => (
              <li key={finding}>{finding}</li>
            ))}
          </ul>
        </div>
      )}

      {analysis.possibleMeaning && (
        <div className="space-y-1">
          <h5 className="text-[13px] font-bold text-[#2A1F1D] flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
            <span>What This May Mean in Context</span>
          </h5>
          <p className="text-[13px] text-[#5C4B47] leading-relaxed">{analysis.possibleMeaning}</p>
        </div>
      )}

      {analysis.questionsForDoctor.length > 0 && (
        <div className="rounded-xl bg-[#F7EEDC]/80 border border-[#EFE1DA] p-3 space-y-1.5">
          <h5 className="text-[13px] font-bold text-[#2A1F1D] flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-[#C44736]" aria-hidden="true" />
            <span>Suggested Questions for Your Clinician</span>
          </h5>
          <ul className="list-disc pl-5 space-y-1 text-[13px] text-[#5C4B47]">
            {analysis.questionsForDoctor.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {analysis.missingOrUnclearFields.length > 0 && (
        <div className="text-[12px] text-[#7D6B67]">
          <strong>Missing or unclear sections:</strong>{' '}
          {analysis.missingOrUnclearFields.join('; ')}
        </div>
      )}

      <p className="text-[12px] text-[#7D6B67] border-t border-[#EFE1DA] pt-2">
        {analysis.disclaimer}
      </p>
    </div>
  );
}
