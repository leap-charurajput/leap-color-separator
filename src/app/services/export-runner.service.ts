import { Injectable } from '@angular/core';
import { ControllerService } from './controller.service';
import { LeapSepsLogService } from './leap-seps-log.service';
import { roiLogEvent } from './roi';
import { ExportResultFile } from '../components/export-results-modal/export-results-modal.component';
import { ExportSeparationsOptions } from '../components/export-separations-form/export-separations-form.component';

export interface ExportRunResult {
	/** One entry per file written, for the export-results modal. */
	files: ExportResultFile[];
	/** Labels of the exports that completed ("Print Guide PDF", "Postscript and Seps Preview"). */
	succeeded: string[];
	/** "<label>: <reason>" per export that failed. */
	errors: string[];
}

/*
 * The Export Separations run, as a promise: hide the top reg mark, write Control/Version into the
 * document, copy the separation .ai, then the Print Guide PDF and PostScript + Distiller Seps Preview.
 * Same order and same controller calls as the Plates tab export (separation-colors
 * handleExportSeparations / runExports / runPdfAndPostscriptExports), which the Export tab uses.
 *
 * Follow-up: switch the Plates tab to this service so the pipeline lives in one place.
 */
@Injectable({ providedIn: 'root' })
export class ExportRunnerService {
	constructor(private controller: ControllerService, private leapSepsLog: LeapSepsLogService) {}

	/**
	 * @param options what the export form returned (buildExportOptions already pushed the overrides)
	 * @param inks    plate names for the PostScript export (host layer names, removed plates excluded)
	 * @param docName graphic / document name for the ROI event
	 */
	async run(options: ExportSeparationsOptions, inks: string[], docName: string): Promise<ExportRunResult> {
		const result: ExportRunResult = { files: [], succeeded: [], errors: [] };
		const describe = (err: any) => (err && (err.message || err.reason) ? err.message || err.reason : String(err));

		/* Reg mark hidden first so the save and every exported file have it hidden. Never blocks. */
		try {
			const res = await this.controller.hideTopRegMarkForExport();
			if (!res || res.success !== true) {
				console.error('[EXPORT] Hide Top Reg Mark failed:', res?.error || 'unknown error');
			}
		} catch (err) {
			console.error('[EXPORT] Hide Top Reg Mark error:', describe(err));
		}

		/* Blank values are skipped by the writer, so an existing frame value is kept. Never blocks. */
		try {
			const res = await this.controller.updateControlAndVersionNumbers(options.controlNumber, options.versionNumber);
			if (!res || res.success !== true) {
				console.error('[EXPORT] Control/Version number update failed:', res?.error || 'unknown error');
			}
		} catch (err) {
			console.error('[EXPORT] Control/Version number update error:', describe(err));
		}

		/* The separation .ai copy always runs, before any PDF saveAs. Best-effort. */
		try {
			const res = await this.controller.copySeparationFile();
			if (res && res.success) {
				if (!res.skipped) this.pushFile(result, 'Separation File (.ai)', res.filePath);
			} else {
				console.error('[EXPORT] Separation file copy failed: ' + (res?.error || 'unknown error'));
			}
		} catch (err) {
			console.error('[EXPORT] Separation file copy error: ' + describe(err));
		}

		if (options.exportPrintGuide) {
			const label = 'Print Guide PDF';
			try {
				const res = await this.controller.exportPrintGuidePDF();
				if (res && res.success) {
					result.succeeded.push(label);
					this.pushFile(result, label, res.filePath);
				} else {
					result.errors.push(label + ': ' + (res?.error || 'Failed'));
				}
			} catch (err) {
				result.errors.push(label + ': ' + describe(err));
			}
		}

		if (options.exportPostscript) {
			const label = 'Postscript and Seps Preview';
			try {
				const ps = await this.controller.exportPostscript(inks);
				if (!ps?.success || !ps?.filePath) {
					result.errors.push(label + ': ' + (ps?.error || 'PostScript export failed'));
				} else {
					this.pushFile(result, 'PostScript (.ps)', ps.filePath);
					const distill = await this.controller.distillSeparationsPreviewPDF(ps.filePath);
					if (distill && distill.success) {
						result.succeeded.push(label);
						this.pushFile(result, 'Seps Preview PDF', distill.filePath);
						roiLogEvent({
							action: 'sepexport',
							doc: docName || '',
							artboards: inks.length,
							elements: { SpotColors: inks.length, Separations: inks.length }
						});
					} else {
						result.errors.push(label + ': ' + (distill?.error || 'Distiller failed'));
					}
				}
			} catch (err) {
				result.errors.push(label + ': ' + describe(err));
			}
		}

		if (result.errors.length) {
			console.warn('[EXPORT] ' + result.succeeded.length + ' exported, ' + result.errors.length + ' failed', result.errors);
		}
		return result;
	}

	/* De-duped by path; logs one "[EXPORT] <label> -> <path>" line per file, like the Plates export. */
	private pushFile(result: ExportRunResult, label: string, filePath: string | undefined | null): void {
		const path = String(filePath || '').trim();
		if (!path || result.files.some((f) => f.path === path)) return;
		result.files.push({ label, path, name: path.split(/[\\/]/).pop() || path });
		this.leapSepsLog.logInfo('EXPORT', label + ' -> ' + path);
	}
}
