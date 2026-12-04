import { Component, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { PostscriptReadinessIssue } from '../postscript-setup-alert/postscript-setup-alert.component';
import {
	ExportSeparationsFormComponent,
	ExportSeparationsOptions
} from '../export-separations-form/export-separations-form.component';

/* Kept importable from here for existing callers; the form owns these types now. */
export type {
	ExportDestinationPreview,
	ExportTokenInput,
	ExportSeparationsOptions
} from '../export-separations-form/export-separations-form.component';

/*
 * Modal shell around app-export-separations-form (opened from the Plates tab Export button). The
 * fields, path preview and override logic live in the form so the Export tab can show the same thing
 * inline.
 */
@Component({
	selector: 'app-export-separations-modal',
	templateUrl: './export-separations-modal.component.html',
	styleUrls: ['./export-separations-modal.component.css']
})
export class ExportSeparationsModalComponent {
	@Input() isOpen = false;
	@Input() postscriptReady = true;
	@Input() postscriptIssues: PostscriptReadinessIssue[] = [];
	@Output() close = new EventEmitter<void>();
	@Output() export = new EventEmitter<ExportSeparationsOptions>();

	@ViewChild('exportForm') exportForm?: ExportSeparationsFormComponent;

	onExport(): void {
		if (!this.exportForm) {
			return;
		}
		/* buildExportOptions pushes the overrides the export scripts read, so emit only after it. */
		this.export.emit(this.exportForm.buildExportOptions());
		this.close.emit();
	}

	onCancel(): void {
		this.close.emit();
	}

	onOverlayClick(event: MouseEvent): void {
		event.stopPropagation();
	}
}
