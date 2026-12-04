import { ChangeDetectorRef, Component, Input, NgZone, OnChanges, SimpleChanges, ViewChild } from '@angular/core';
import { ControllerService } from '../../services/controller.service';
import { ExportRunnerService } from '../../services/export-runner.service';
import { ExportResultFile } from '../../components/export-results-modal/export-results-modal.component';
import { ExportSeparationsFormComponent } from '../../components/export-separations-form/export-separations-form.component';
import { ExportSettingsSectionComponent } from '../../components/export-settings-section/export-settings-section.component';
import { PostscriptReadinessIssue } from '../../components/postscript-setup-alert/postscript-setup-alert.component';

/** What the front document is, as far as exporting goes. */
type ExportDocState = 'loading' | 'noDocument' | 'notSeparated' | 'preparedOnly' | 'ready' | 'error';

/*
 * Export tab: the Export Separations form + Export button for the front separation document, and the
 * Export Settings below it — the same pieces as the Plates-tab Export modal and Settings > Export
 * Settings, on one page.
 */
@Component({
	selector: 'app-export',
	templateUrl: './export.component.html',
	styleUrls: ['./export.component.css']
})
export class ExportComponent implements OnChanges {
	/** True while this tab is the visible one. Everything reloads each time it turns on. */
	@Input() active = false;
	@Input() documentRefreshKey = 0;
	/*
	 * Plate names for the PostScript export, from the Plates tab (its current plate list, removed
	 * plates excluded) so both export buttons send the same inks. Falls back to the document's
	 * SeparatedLayerNames when the Plates tab has no rows loaded.
	 */
	@Input() inkProvider: (() => string[]) | null = null;

	@ViewChild('exportForm') exportForm?: ExportSeparationsFormComponent;
	@ViewChild('settingsSection') settingsSection?: ExportSettingsSectionComponent;

	readonly isRunningInBrowser = !(window as any).__adobe_cep__ && !(window as any).leap;

	docState: ExportDocState = 'loading';
	docError = '';
	docPath = '';
	graphicName = '';
	profileName = '';
	private separatedLayerNames: string[] = [];

	postscriptReady = true;
	postscriptIssues: PostscriptReadinessIssue[] = [];

	exporting = false;
	resultsOpen = false;
	resultFiles: ExportResultFile[] = [];
	resultMessage = 'Export process done';

	/** Bumped on every document check so the form re-prefills even for the same document. */
	formResetKey = 0;
	private checkId = 0;

	constructor(
		private controller: ControllerService,
		private exportRunner: ExportRunnerService,
		private ngZone: NgZone,
		private cdr: ChangeDetectorRef
	) {}

	ngOnChanges(changes: SimpleChanges): void {
		const becameActive = changes['active'] && this.active;
		const docChanged = changes['documentRefreshKey'] && !changes['documentRefreshKey'].firstChange && this.active;
		if (becameActive || docChanged) {
			this.refresh();
		}
	}

	/** The form is live only while the tab is shown and backed by a separated document. */
	get formActive(): boolean {
		return this.active && this.docState === 'ready';
	}

	refresh(): void {
		this.settingsSection?.reload();
		if (this.isRunningInBrowser) {
			this.docState = 'noDocument';
			return;
		}
		if (this.exporting) {
			return; // a check mid-export would reset the form under the running export
		}
		this.checkDocument();
	}

	private checkDocument(): void {
		const id = ++this.checkId;
		this.docState = 'loading';
		this.docError = '';
		this.controller
			.checkSeparatedDocument()
			.then((result: any) => {
				if (id !== this.checkId) return;
				const data = result?.success ? result.data : null;
				let state: ExportDocState;
				if (!data || !data.hasDocument) {
					state = 'noDocument';
				} else if (!data.isSeparatedDoc) {
					state = 'notSeparated';
				} else if (String(data.separationStatus || '') === 'preparedForSeps') {
					/* Prepared but not generated: no plates yet, nothing to export. */
					state = 'preparedOnly';
				} else {
					state = 'ready';
				}
				this.docPath = String(data?.docPath || '');
				this.graphicName = String(data?.profileMetaData?.graphicName || data?.graphicName || '');
				this.profileName = String(data?.profileMetaData?.profileName || '');
				this.separatedLayerNames = Array.isArray(data?.separatedLayerNames)
					? data.separatedLayerNames.map((n: any) => String(n || '').trim()).filter((n: string) => n !== '')
					: [];

				if (state !== 'ready') {
					this.applyDocState(state);
					return;
				}
				/* Readiness first, so the form opens with the PostScript checkbox already right. */
				return Promise.resolve(this.controller.checkPostscriptReadiness({ requireDocument: true }))
					.then((ps: any) => {
						if (ps?.success) {
							this.postscriptReady = !!ps.ready;
							this.postscriptIssues = Array.isArray(ps.issues) ? ps.issues : [];
						}
					})
					.catch(() => {})
					.then(() => {
						if (id === this.checkId) this.applyDocState('ready');
					});
			})
			.catch((err: any) => {
				if (id !== this.checkId) return;
				this.docError = err?.message || err?.reason || 'Could not read the front document.';
				this.applyDocState('error');
			});
	}

	private applyDocState(state: ExportDocState): void {
		this.ngZone.run(() => {
			this.docState = state;
			this.formResetKey++;
			this.cdr.detectChanges();
		});
	}

	private getInks(): string[] {
		const fromPlates = this.inkProvider ? this.inkProvider() : [];
		return Array.isArray(fromPlates) && fromPlates.length > 0 ? fromPlates : this.separatedLayerNames;
	}

	onExport(): void {
		if (!this.exportForm || this.exporting || this.docState !== 'ready' || !this.exportForm.hasSelectedExport) {
			return;
		}
		const options = this.exportForm.buildExportOptions();
		this.exporting = true;
		this.exportRunner
			.run(options, this.getInks(), this.graphicName)
			.then((result) => {
				this.ngZone.run(() => {
					this.resultFiles = result.files;
					this.resultMessage = result.errors.length
						? 'Export finished with errors: ' + result.errors.join('; ')
						: 'Export process done';
					this.resultsOpen = true;
					this.cdr.detectChanges();
				});
			})
			.catch((err: any) => {
				this.ngZone.run(() => {
					this.resultFiles = [];
					this.resultMessage = 'Export failed: ' + (err?.message || err?.reason || String(err));
					this.resultsOpen = true;
					this.cdr.detectChanges();
				});
			})
			.finally(() => {
				this.ngZone.run(() => {
					this.exporting = false;
					this.cdr.detectChanges();
				});
			});
	}

	onResultsClose(): void {
		this.resultsOpen = false;
		/* Control/Version were just written into the document; re-read so the form shows them. */
		this.refresh();
	}

	onReveal(filePath: string): void {
		const result = this.controller.revealFileInFinder(filePath);
		if (!result.success) {
			console.error('[EXPORT] Reveal in Finder failed: ' + (result.error || 'unknown error'));
		}
	}
}
