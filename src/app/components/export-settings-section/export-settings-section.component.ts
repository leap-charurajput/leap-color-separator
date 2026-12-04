import { Component, OnInit } from '@angular/core';
import { ControllerService } from '../../services/controller.service';
import { ExportSettings, GraphicPositionChip } from '../export-settings-panel/export-settings-panel.component';

/*
 * app-export-settings-panel plus everything it needs: loads the saved export settings, the Excel
 * token columns, the graphic position chips and the profile codes, and saves each edit. Used by
 * Settings > Export Settings and by the Export tab so both show and save the same thing.
 */
@Component({
	selector: 'app-export-settings-section',
	template: `
		<app-export-settings-panel
			[exportSettings]="exportSettings"
			[excelColumns]="excelColumns"
			[graphicPositions]="graphicPositions"
			[profileCodes]="profileCodes"
			(exportSettingChange)="onExportSettingChange($event)"
		></app-export-settings-panel>
	`
})
export class ExportSettingsSectionComponent implements OnInit {
	exportSettings: ExportSettings = {
		printGuideFilePath: '',
		separationPreviewFilePath: '',
		postscriptFilePath: ''
	};
	excelColumns: string[] = [];
	/* Chip label is the ABBV (what fills the [POS] token), tooltip the DESC — from graphic_positions.json. */
	graphicPositions: GraphicPositionChip[] = [];
	profileCodes: string[] = [];

	constructor(private controller: ControllerService) {}

	ngOnInit(): void {
		this.reload();
	}

	/** Re-read everything from disk (the Export tab calls this when it is shown again). */
	reload(): void {
		this.loadExportSettings();
		this.loadExportTokenData();
		this.loadGraphicPositionChips();
		this.loadProfileCodes();
	}

	onExportSettingChange(update: { field: keyof ExportSettings; value: string }): void {
		this.exportSettings = { ...this.exportSettings, [update.field]: update.value };
		this.controller.saveExportSettings(this.exportSettings).then((result) => {
			if (!result.success) {
				console.error('Failed to save export settings:', result.error);
			}
		});
	}

	private loadExportSettings(): void {
		this.controller.loadExportSettings().then((result) => {
			if (result.success && result.data) {
				const s = result.data as any;
				this.exportSettings = {
					printGuideFilePath: s?.printGuideFilePath != null ? String(s.printGuideFilePath) : '',
					separationPreviewFilePath: s?.separationPreviewFilePath != null ? String(s.separationPreviewFilePath) : '',
					postscriptFilePath: s?.postscriptFilePath != null ? String(s.postscriptFilePath) : ''
				};
			}
		});
	}

	private loadExportTokenData(): void {
		this.controller
			.getExportSettingsTokenData()
			.then((result) => {
				if (result?.success) {
					this.excelColumns = Array.isArray(result.excelColumns) ? result.excelColumns : [];
				}
			})
			.catch(() => {
				this.excelColumns = [];
			});
	}

	private loadGraphicPositionChips(): void {
		this.controller
			.getGraphicPositionOptionsFromJson()
			.then((result) => {
				const entries = result?.success && Array.isArray(result.entries) ? result.entries : [];
				const seen = new Set<string>();
				const chips: GraphicPositionChip[] = [];
				entries.forEach((entry: { desc: string; abbv: string }) => {
					const desc = String(entry?.desc || '').trim();
					const abbv = String(entry?.abbv || '').trim() || desc;
					if (!abbv || seen.has(abbv)) return;
					seen.add(abbv);
					chips.push({ label: abbv, value: abbv, title: desc || abbv });
				});
				this.graphicPositions = chips;
			})
			.catch(() => {
				this.graphicPositions = [];
			});
	}

	/* Distinct "Profile Code" values from Profiles.json, in file order. */
	private loadProfileCodes(): void {
		this.controller
			.getSeparationProfiles()
			.then((result: any) => {
				const profiles = result?.success && Array.isArray(result.profiles) ? result.profiles : [];
				const seen = new Set<string>();
				this.profileCodes = profiles
					.map((p: any) => String(p?.['Profile Code'] || '').trim())
					.filter((code: string) => {
						if (!code || seen.has(code)) return false;
						seen.add(code);
						return true;
					});
			})
			.catch(() => {
				this.profileCodes = [];
			});
	}
}
