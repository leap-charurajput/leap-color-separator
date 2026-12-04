import {
	ChangeDetectorRef,
	Component,
	Input,
	OnChanges,
	OnDestroy,
	OnInit,
	SimpleChanges
} from '@angular/core';
import { Subscription } from 'rxjs';
import { ConfirmDialogCheckboxOption } from '../../components/confirm-dialog/confirm-dialog.component';
import { SeparationProfileActionDialogResult } from '../../components/separation-profile-action-dialog/separation-profile-action-dialog.component';
import { AddSeparationDialogResult, AddSeparationDialogStyleOption } from '../../components/add-separation-dialog/add-separation-dialog.component';
import { ControllerService } from '../../services/controller.service';
import { DataIssuesService } from '../../services/data-issues.service';
import { brandFromProfileName, footerBrandFromProfileName } from '../../services/brand';
import { GraphicsDataService } from '../../services/graphics-data.service';
import { LeapSepsLogService } from '../../services/leap-seps-log.service';
import { roiLogEvent } from '../../services/roi';

interface Separation {
	id: number;
	profile: string;
	styles: string[];
	colors: string[];
	sepFileName: string;
	isCreated: boolean;
	/*
	 * Set only on a SEPARATE same-profile group (2026-10-02): a second separation with the same
	 * profile as an existing group, e.g. "Fanatics_HSWB_Cotton: FM13" beside "Fanatics_HSWB_Cotton:
	 * NKAC". Stored on the entry as profileMetadata.separationGroupId. Ordinary groups have none.
	 */
	groupId?: string;
	/* The one graphic a separate group belongs to — it is shown only there (user decision). */
	graphicScope?: string;
}

interface XmpSeparationGroup {
	profile: string;
	styles: string[];
}

@Component({
	selector: 'app-separations',
	templateUrl: './separations.component.html',
	styleUrls: ['./separations.component.css']
})
export class SeparationsComponent implements OnInit, OnChanges, OnDestroy {
	@Input() documentRefreshKey = 0;

	isRunningInBrowser = false;
	expandedGraphics: Set<string> = new Set();
	graphicOptions: string[] = [];
	isLoadingGraphics = false;
	teamCode = '';
	separations: Separation[] = [];
	/*
	 * Separate same-profile groups, each scoped to one graphic. Kept apart from `separations` (the
	 * document-wide profile groups shown under every graphic) so a separate group never merges into
	 * the ordinary group of the same profile, and never appears under other graphics.
	 */
	separateGroups: Separation[] = [];
	/* Whether the installed JSX can store separate groups (see ControllerService.separationGroupsSupported). */
	separateGroupsSupported = false;
	isLoadingSeparations = false;
	graphicsData: any[] = [];
	availableColors: string[] = [];
	separationPaths: { [key: string]: string } = {};
	/*
	 * The "Separation file path" pattern from Export Settings (export_settings.json →
	 * separationPreviewFilePath). The separation file's NAME is taken from this pattern's basename;
	 * when it is empty, Generate is disabled and the user is asked to set it first.
	 */
	separationFilePathPattern = '';
	graphicFolderStatus: { [key: string]: boolean } = {};
	graphicFileStatus: { [key: string]: boolean } = {};
	isCheckingFolderMap: { [key: string]: boolean } = {};
	hasVersionDocument = false;
	isCheckingDocument = false;
	/*
	 * Standalone (non-LEAP) jobs recorded on the active document's XMP at Export. Deliberately a
	 * SEPARATE list from `separations` (the LEAP list) so neither flow can affect the other.
	 */
	standaloneJobs: any[] = [];
	hasGraphicsPositions = false;
	isSeparatedDoc = false;
	/** Profile names from Profiles.json (Separation Profile Settings); used to disable Generate when profile file missing. */
	profileNamesFromSettings: string[] = [];
	profileNamesLoaded = false;
	/** Add Separation → Profile radio: profile names from Profiles.json, loaded when the dialog opens. */
	addSeparationProfileNames: string[] = [];
	/** Map of profile name (UPPERCASE) -> profile code (from Profiles.json); resolves a separation to its ink-info code. */
	profileNameToCode: { [key: string]: string } = {};
	/** Profile codes / names (UPPERCASE) that have at least one row in profile_ink_exceptions.json. */
	inkInfoProfileCodes = new Set<string>();
	inkInfoProfileNames = new Set<string>();
	/** True once the ink-info presence check has run. */
	inkInfoProfilesLoaded = false;
	/** Current version document path; used to resolve project Batch Excel for style/color codes. */
	versionDocumentPath: string | null = null;
	separatedDocInfo: {
		teamVersionName?: string;
		teamVersionPath?: string;
		leapTemplateName?: string;
		leapTemplatePath?: string;
		profileMetaData?: {
			graphicName?: string;
			createdDate?: string;
			artistName?: string;
			artistInitials?: string;
			styleCodes?: string[];
		};
	} = {};
	/** Show confirmation dialog before deleting all plates */
	showDeleteAllConfirm = false;
	/** Show confirmation before recreating plates (optional cleanup checkboxes) */
	showRecreateAllConfirm = false;
	/** All style codes from team Batch Excel (for New separation dialog). */
	allTeamStyleCodes: string[] = [];
	/** Confirm delete separation .ai file + clear XMP path */
	showDeleteSeparationFileConfirm = false;
	deleteSeparationFileContext: {
		graphicName: string;
		separationId: number;
		profileName: string;
		filePath: string;
		/* Separate same-profile group id; undefined = an ordinary group. */
		groupId?: string;
	} | null = null;
	/** Duplicate / Edit-New separation dialog */
	separationActionDialogOpen = false;
	separationActionDialogMode: 'duplicate' | 'edit-new' = 'edit-new';
	separationActionDialogIsNew = false;
	separationActionDialogContext: {
		graphicName: string;
		separationId: number;
		originalProfileName: string;
		/* Separate same-profile group id; undefined = an ordinary group. */
		groupId?: string;
	} | null = null;
	separationActionDialogStyleCodes: string[] = [];
	separationActionDialogInitialProfile = '';
	separationActionDialogInitialStyles: string[] = [];
	separationActionDialogHasFile = false;
	separationActionDialogInitialDuplicateAi = true;
	separationActionDialogInitialScaleEnabled = false;
	separationActionDialogInitialScalePercent: number | null = 100;
	/** Add separation dialog */
	addSeparationDialogOpen = false;
	addSeparationDialogGraphicName = '';
	isLoadingAddSeparationDialog = false;
	styleCatalogOptions: AddSeparationDialogStyleOption[] = [];
	/** Groups read from XMP LEAPSeparationProfileData to persist manual additions across reopen. */
	xmpSeparationGroups: XmpSeparationGroup[] = [];
	// Checked by default so "Recreate All Plates" performs the same full path cleanup
	// as "Create Separations" out of the box. Users can untick to skip cleanup.
	recreatePlateCheckboxOptions: ConfirmDialogCheckboxOption[] = [
		{
			id: 'deleteUnpaintedPaths',
			label: 'Delete unpainted paths after Merge',
			checked: true
		},
		{
			id: 'deleteLeftoverPaths',
			label: 'Delete leftover paths after Add',
			checked: true
		}
	];
	private documentActivateHandler: (() => void) | null = null;
	private graphicsSubscription: Subscription | null = null;

	constructor(
		private controller: ControllerService,
		private cdr: ChangeDetectorRef,
		private graphicsDataService: GraphicsDataService,
		private leapSepsLog: LeapSepsLogService,
		private dataIssues: DataIssuesService
	) {
		this.isRunningInBrowser = !(window as any).__adobe_cep__ && !(window as any).leap;
	}

	/*
	 * Failure surfacing: log + red banner, NO modal alert. Requested after the splitColors debugging
	 * round — a blocking alert interrupts the artist mid-flow, while the banner carries the same
	 * message, stays dismissible, and everything is already in leap_seps.log for us.
	 */
	private reportFailure(id: string, message: string, detail?: string, scope?: string): void {
		this.dataIssues.report(id, message, detail, scope);
	}

	ngOnInit(): void {
		this.setupDocumentEventListener();
		this.checkVersionDocument();
		this.subscribeToGraphicsData();
		this.startSelectionTracking();
	}

	private subscribeToGraphicsData(): void {
		this.graphicsSubscription = this.graphicsDataService.graphicsData$.subscribe((data) => {
			this.graphicsData = data;
			this.hasGraphicsPositions = data.some((g: any) => g.position && g.position.trim() !== '');
			this.cdr.detectChanges();
		});
	}

	ngOnDestroy(): void {
		this.removeDocumentEventListener();
		this.stopSelectionTracking();
		if (this.graphicsSubscription) {
			this.graphicsSubscription.unsubscribe();
		}
	}


	ngOnChanges(changes: SimpleChanges): void {
		if (changes['documentRefreshKey']) {
			this.refreshData();
		}
	}

	/*
	 * Load the "Separation file path" pattern from Export Settings. Kept in sync on each refresh so a
	 * change in Export Settings reflects in the Generate gating without a reload.
	 */
	async loadSeparationFilePathSetting(): Promise<void> {
		if (this.isRunningInBrowser || typeof this.controller.loadExportSettings !== 'function') {
			this.separationFilePathPattern = '';
			return;
		}
		try {
			const res: any = await this.controller.loadExportSettings();
			this.separationFilePathPattern =
				res && res.success && res.data && res.data.separationPreviewFilePath != null
					? String(res.data.separationPreviewFilePath).trim()
					: '';
		} catch (e) {
			this.separationFilePathPattern = '';
		}
		this.cdr.detectChanges();
	}

	/* True when the Separation file path (Export Settings) is not configured — Generate is blocked. */
	get isSeparationFilePathMissing(): boolean {
		return !this.separationFilePathPattern || this.separationFilePathPattern.trim() === '';
	}

	async refreshData(): Promise<void> {
		this.isCheckingDocument = true;
		this.cdr.detectChanges();
		try {
			await this.loadSeparationFilePathSetting();
			await this.checkVersionDocument();
			if (this.hasVersionDocument) {
				await this.loadGraphicsList();
				await this.loadGraphicsData();
				await this.loadSeparationPaths();
				await this.loadTeamCode();
			} else if (!this.isSeparatedDoc) {
				this.graphicOptions = [];
				this.teamCode = '';
				this.separations = [];
				this.separateGroups = [];
				this.graphicsData = [];
				this.separationPaths = {};
				this.hasGraphicsPositions = false;
				this.isSeparatedDoc = false;
				this.cdr.detectChanges();
			}
		} catch (err) {
			console.error('[Separations] refreshData error:', err);
		} finally {
			this.isCheckingDocument = false;
			this.cdr.detectChanges();
		}
	}

	setupDocumentEventListener(): void {
		if (this.isRunningInBrowser || !(window as any).session) {
			return;
		}

		try {
			const csInterface = (window as any).session.scriptLoader().cs;
			const EVENT_DOCUMENT_ACTIVATE = 'documentAfterActivate';

			this.documentActivateHandler = () => {
				this.checkVersionDocument();
				this.loadTeamCode();
				this.loadGraphicsList();
				this.loadGraphicsData();
				this.loadSeparationPaths();
			};

			csInterface.addEventListener(EVENT_DOCUMENT_ACTIVATE, this.documentActivateHandler);
		} catch (err) { }
	}

	removeDocumentEventListener(): void {
		if (this.isRunningInBrowser || !(window as any).session || !this.documentActivateHandler) {
			return;
		}

		try {
			const csInterface = (window as any).session.scriptLoader().cs;
			const EVENT_DOCUMENT_ACTIVATE = 'documentAfterActivate';

			csInterface.removeEventListener(EVENT_DOCUMENT_ACTIVATE, this.documentActivateHandler);
			this.documentActivateHandler = null;
		} catch (err) { }
	}

	/*
	 * ----- NN Pro product mode (docs/TODO.md "NN Pro separation support") -----
	 * An NN Pro PRODUCT behaves like a version document on this tab. Sources differ:
	 * graphic options = colorSepsConfig position artboards, style codes = the player row's
	 * "Lineup Style Code", colors = its "Color Code", teamCode = "Team Org Code".
	 * Everything downstream (profile lookup via Styles.xlsx, GraphicsOrganizationData,
	 * separation groups) is the unchanged LEAP path.
	 */
	isNNProDoc = false;
	private nnProContext: any = null;

	private async detectNNPro(): Promise<boolean> {
		try {
			const context = await this.controller.resolveNNProContext();
			if (!context || !context.isNNProProduct) {
				return false;
			}
			/* No positions config = OLD product → standalone form/jobs path (mirror of the
			   Graphics-tab gating), not the organize mode. */
			const positions = context.colorSepsConfig?.positions;
			const hasPositions =
				Array.isArray(positions) && positions.some((p: any) => p && String(p.artboard || '').trim() !== '');
			if (!hasPositions) {
				return false;
			}
			this.nnProContext = context;
			this.isNNProDoc = true;
			this.hasVersionDocument = true;
			this.versionDocumentPath = context.documentPath || null;
			return true;
		} catch (e) {
			return false;
		}
	}

	/** NN Pro style codes — the player row's "Lineup Style Code", comma/semicolon-split. */
	private nnProStyleCodes(): string[] {
		const raw = this.nnProContext?.playerRow ? this.nnProContext.playerRow['Lineup Style Code'] : null;
		if (raw == null) return [];
		return String(raw)
			.split(/[,;]+/)
			.map((code) => code.trim())
			.filter((code) => code !== '');
	}

	/** NN Pro colorway list — the player row's "Color Code" (may be a NUMBER from Excel). */
	private nnProColorList(): string[] {
		const code = this.nnProContext?.playerRow ? this.nnProContext.playerRow['Color Code'] : null;
		const text = code != null ? String(code).trim() : '';
		return text !== '' ? [text] : [];
	}

	/*
	 * NN Pro Prepare: open the STANDALONE form prefilled from the player row + this profile group.
	 * The user selects the artwork on the product, Exports, and runs Prepare from the form — the
	 * standard standalone flow from there (SEP doc lands in <product folder>/SEPS until the NN Pro
	 * output folder is decided). Position prefills from this graphic's Organize Graphics row.
	 */
	private openStandaloneFormForNNProGroup(separationId: number, graphicName: string): void {
		const separation = this.findSeparationById(separationId);
		const row = this.nnProContext?.playerRow || {};
		const text = (key: string): string => (row && row[key] != null ? String(row[key]).trim() : '');
		const graphicEntry = this.graphicsData.find((g: any) => g && g.name === graphicName);
		const job = {
			itemId: text('Item_ID'),
			position: (graphicEntry && graphicEntry.position) || '',
			teamCode: text('Team Org Code'),
			league: text('League_desc'),
			styleCode:
				(separation?.styles && separation.styles[0]) ||
				text('Lineup Style Code').split(/[,;]+/)[0].trim(),
			profileName:
				separation && separation.profile && separation.profile !== 'Unknown Profile'
					? separation.profile
					: '',
			teamName: text('Graphic Org Name'),
			concept: text('Graphic Concept Code'),
			garmentColorCode: text('Color Code'),
			graphicName: text('Graphic_Name'),
			graphicCode: text('Graphic_code'),
			player: text('Player Full Name'),
			season: text('Style Season'),
			sourceDocumentPath: this.nnProContext?.documentPath || ''
		};
		this.leapSepsLog.logClick('Prepare for Seps (NN Pro -> standalone form)', {
			separationId,
			graphicName,
			profile: job.profileName,
			style: job.styleCode,
			position: job.position
		});
		const nav = (window as any).__LEAP_TAB_NAVIGATION__;
		if (nav && typeof nav.openStandalone === 'function') {
			nav.openStandalone(job);
		} else {
			this.reportFailure('separation-generate', 'Could not open the standalone form for this NN Pro product.');
		}
	}

	async checkVersionDocument(): Promise<void> {
		this.isCheckingDocument = true;
		this.isNNProDoc = false;
		this.nnProContext = null;
		try {
			const separatedResult = await this.controller.checkSeparatedDocument();
			// Debug: share this console output to inspect XMP/document detection
			console.log('[Separations] checkSeparatedDocument result:', JSON.stringify({
				success: separatedResult?.success,
				isSeparatedDoc: separatedResult?.data?.isSeparatedDoc,
				docPath: separatedResult?.data?.docPath,
				docName: separatedResult?.data?.docName,
				_debug: separatedResult?.data?._debug
			}, null, 2));
			if (separatedResult.success && separatedResult.data && separatedResult.data.isSeparatedDoc) {
				this.isSeparatedDoc = true;
				this.separatedDocInfo = { ...(separatedResult.data || {}) };
				this.hasVersionDocument = false;
				this.versionDocumentPath = null;
				this.isCheckingDocument = false;

				// Try to fetch styleInfo if missing from XMP but styleCodes are present
				const meta: any = this.separatedDocInfo.profileMetaData;
				if (meta && !meta.styleInfo && meta.styleCodes && Array.isArray(meta.styleCodes) && meta.styleCodes.length > 0) {
					try {
						const styleRes = await this.controller.getStyleInformation(meta.styleCodes);
						if (styleRes?.success && styleRes.styleInfoMap) {
							const firstCode = meta.styleCodes[0];
							const styleInfo = styleRes.styleInfoMap[firstCode];
							if (styleInfo) {
								meta.styleInfo = styleInfo;
							}
						}
					} catch (e) {
						console.warn('[Separations] Failed to fetch styleInfo for separated doc', e);
					}
				}

				// Debug: full payload received by Separations (should show template/version links and profileMetaData)
				console.log('[Separations] separatedDocInfo set (Current sep UI data):', {
					hasProfileMetaData: !!this.separatedDocInfo.profileMetaData,
					hasStyleInfo: !!(this.separatedDocInfo.profileMetaData as any)?.styleInfo,
					graphicName: (this.separatedDocInfo.profileMetaData as any)?.graphicName,
					artistName: (this.separatedDocInfo.profileMetaData as any)?.artistName,
					artistInitials: (this.separatedDocInfo.profileMetaData as any)?.artistInitials,
					teamVersionName: this.separatedDocInfo.teamVersionName,
					leapTemplateName: this.separatedDocInfo.leapTemplateName,
					willShowRows: !!(
						this.separatedDocInfo.teamVersionName ||
						this.separatedDocInfo.leapTemplateName ||
						((this.separatedDocInfo.profileMetaData as any)?.graphicName || '').trim() ||
						((this.separatedDocInfo.profileMetaData as any)?.artistName || (this.separatedDocInfo.profileMetaData as any)?.artistInitials || '').trim()
					)
				});
				this.cdr.detectChanges();
				await this.loadProfileNamesFromSettings();
				return;
			}
			this.isSeparatedDoc = false;
			this.separatedDocInfo = {};
			const result = await this.controller.getTemplateInfo();
			if (this.isSeparatedDoc || !result) return;
			if (result.success && result.hasDocument) {
				const isVersionFile = result.hasDocument && result.data && result.data.teamCode;
				this.hasVersionDocument = !!isVersionFile;
				this.versionDocumentPath = result.documentPath || null;

				/* Not a LEAP version doc — an NN Pro PRODUCT drives this tab with NN Pro sources. */
				if (!this.hasVersionDocument) {
					await this.detectNNPro();
				}

				/*
				 * Standalone (non-LEAP) jobs recorded on THIS document (at Export, or via the form's
				 * Done). Looked up when the document is not a LEAP version document — and for NN Pro
				 * organize-mode products, whose Done-recorded jobs are what actually run Prepare. The
				 * LEAP path never pays for it and can never be influenced by it.
				 */
				if (!this.hasVersionDocument || this.isNNProDoc) {
					await this.loadStandaloneJobs();
				} else {
					this.standaloneJobs = [];
				}

				if (this.hasVersionDocument) {
					await this.loadVersionDocumentData();
				}
			} else {
				this.hasVersionDocument = false;
				this.versionDocumentPath = null;
				this.graphicOptions = [];
				this.teamCode = '';
				this.separations = [];
				this.separateGroups = [];
				this.graphicsData = [];
				this.separationPaths = {};
				this.hasGraphicsPositions = false;
				/*
				 * getTemplateInfo FAILS for a non-LEAP document ("JSON file not found…") — the NN Pro
				 * product case lands here too (no team JSON next to it), so check NN Pro first.
				 */
				if (await this.detectNNPro()) {
					await this.loadStandaloneJobs();
					await this.loadVersionDocumentData();
				} else {
					/* …and it is also exactly where standalone jobs live. Clearing the list here made the
					   tab fall back to "Please open the version document" straight after an export, so load
					   them in this branch too. */
					await this.loadStandaloneJobs();
				}
			}
		} catch (err) {
			console.error('[Separations] checkVersionDocument error:', err);
			this.hasVersionDocument = false;
		} finally {
			// Debug: final state after check (share this to verify UI state)
			console.log('[Separations] checkVersionDocument state:', {
				isSeparatedDoc: this.isSeparatedDoc,
				hasVersionDocument: this.hasVersionDocument,
				versionDocumentPath: this.versionDocumentPath,
				isCheckingDocument: this.isCheckingDocument,
				separatedDocInfoKeys: this.isSeparatedDoc ? Object.keys(this.separatedDocInfo || {}) : []
			});
			this.isCheckingDocument = false;
			this.cdr.detectChanges();
		}
	}

	/*
	 * Look up the custom UB names array for a profile from the raw Profiles.json. Returns four
	 * entries (UB1-4); empty strings mean "use the default White UB N naming". Matches by profile
	 * code first, then profile name.
	 */
	private async resolveUnderbaseNamesForProfile(profileCode: string, profileName: string): Promise<string[]> {
		const empty = ['', '', '', ''];
		try {
			if (this.isRunningInBrowser || !this.controller.getSeparationProfiles) return empty;
			const result: any = await this.controller.getSeparationProfiles();
			const profiles: any[] = result && result.success && Array.isArray(result.profiles) ? result.profiles : [];
			const code = String(profileCode || '').trim().toLowerCase();
			const name = String(profileName || '').trim().toLowerCase();
			const match = profiles.find((p) => {
				const pc = String((p && (p['Profile Code'] ?? p.profileCode)) || '').trim().toLowerCase();
				const pn = String((p && (p['Profile Name'] ?? p.profileName ?? p.name)) || '').trim().toLowerCase();
				return (!!code && pc === code) || (!!name && pn === name);
			});
			const arr = match && Array.isArray(match.underbaseNames) ? match.underbaseNames : null;
			if (!arr) return empty;
			return [0, 1, 2, 3].map((i) => (arr[i] != null ? String(arr[i]).trim() : ''));
		} catch (_) {
			return empty;
		}
	}

	loadProfileNamesFromSettings(): Promise<void> {
		if (this.isRunningInBrowser || !this.controller.getSeparationProfiles) {
			return Promise.resolve();
		}
		if (!this.hasVersionDocument && !this.isSeparatedDoc) {
			return Promise.resolve();
		}
		return this.controller
			.getSeparationProfiles()
			.then((result: any) => {
				if (result && result.success && Array.isArray(result.profiles)) {
					this.profileNamesFromSettings = (result.profiles as any[])
						.map((p: any) => {
							const name = p && (p['Profile Name'] ?? p.profileName ?? p.name) != null
								? String(p['Profile Name'] ?? p.profileName ?? p.name).trim()
								: '';
							return name;
						})
						.filter(Boolean);
					/* Build a profile name (UPPERCASE) -> code map so a separation can be matched to its ink-info code. */
					const nameToCode: { [key: string]: string } = {};
					for (const p of result.profiles as any[]) {
						const nm = String((p && (p['Profile Name'] ?? p.profileName ?? p.name)) || '').trim();
						const cd = String((p && (p['Profile Code'] ?? p.profileCode)) || '').trim();
						if (nm) nameToCode[nm.toUpperCase()] = cd;
					}
					this.profileNameToCode = nameToCode;
				} else {
					this.profileNamesFromSettings = [];
					this.profileNameToCode = {};
				}
				this.profileNamesLoaded = true;
				this.cdr.detectChanges();
			})
			.catch((err) => {
				this.profileNamesFromSettings = [];
				this.profileNamesLoaded = true;
				this.cdr.detectChanges();
			});
	}

	/**
	 * Load which profiles have ink information in profile_ink_exceptions.json, so the Separations page can
	 * warn (and disable Generate) when a profile's inks have not been imported. Runs AFTER
	 * loadProfileNamesFromSettings (it relies on the name -> code map).
	 */
	loadInkInfoProfileCodes(): Promise<void> {
		if (this.isRunningInBrowser || !this.controller.getInkExceptionProfileCodes) {
			this.inkInfoProfilesLoaded = true;
			return Promise.resolve();
		}
		return this.controller
			.getInkExceptionProfileCodes()
			.then((result: any) => {
				const codes = result && result.success && Array.isArray(result.profileCodes) ? result.profileCodes : [];
				const names = result && result.success && Array.isArray(result.profileNames) ? result.profileNames : [];
				this.inkInfoProfileCodes = new Set<string>(
					codes.map((c: any) => String(c || '').trim().toUpperCase()).filter(Boolean)
				);
				this.inkInfoProfileNames = new Set<string>(
					names.map((n: any) => String(n || '').trim().toUpperCase()).filter(Boolean)
				);
				this.inkInfoProfilesLoaded = true;
				this.cdr.detectChanges();
			})
			.catch(() => {
				this.inkInfoProfileCodes = new Set<string>();
				this.inkInfoProfileNames = new Set<string>();
				this.inkInfoProfilesLoaded = true;
				this.cdr.detectChanges();
			});
	}

	/* The full load chain for a workable document (LEAP version doc or NN Pro product). */
	private async loadVersionDocumentData(): Promise<void> {
		await this.loadProfileNamesFromSettings();
		await this.loadInkInfoProfileCodes();
		await this.loadGraphicsList();
		await this.loadGraphicsData();
		await this.loadSeparationPaths();
		await this.loadTeamCode();
	}

	async loadTeamCode(): Promise<void> {
		if (this.isNNProDoc) {
			/* NN Pro: teamCode = the player row's "Team Org Code"; document path is already set. */
			const row = this.nnProContext?.playerRow;
			this.teamCode = row && row['Team Org Code'] != null ? String(row['Team Org Code']) : '';
			await this.loadAvailableColors();
			await this.loadSeparations();
			return;
		}
		try {
			const result = await this.controller.getTemplateInfo();
			if (result.success && result.data && result.data.teamCode) {
				this.teamCode = result.data.teamCode;
				if (result.documentPath) {
					this.versionDocumentPath = result.documentPath;
				}
				if (this.teamCode && this.teamCode !== '') {
					await this.loadAvailableColors();
					await this.loadSeparations();
				}
			} else {
				this.teamCode = '';
				this.separations = [];
				this.separateGroups = [];
				this.cdr.detectChanges();
			}
		} catch (err) {
			console.error('[Separations] loadTeamCode error:', err);
		}
	}

	async loadAvailableColors(): Promise<void> {
		if (this.isNNProDoc) {
			/* NN Pro: the product carries ONE colorway — the player row's "Color Code". */
			this.availableColors = this.nnProColorList();
			return;
		}
		if (!this.teamCode || this.teamCode === '') {
			return;
		}

		if (this.isRunningInBrowser) {
			return;
		}

		try {
			const result = await this.controller.getColorCodesFromExcel(this.teamCode, this.versionDocumentPath || undefined);
			if (result.success && result.colors && Array.isArray(result.colors)) {
				this.availableColors = result.colors;
			} else {
				this.availableColors = [];
			}
		} catch (err) {
			console.error('[Separations] loadAvailableColors error:', err);
			this.availableColors = [];
		}
	}

	async loadGraphicsList(): Promise<void> {
		if (this.isRunningInBrowser) {
			return;
		}

		if (this.isNNProDoc) {
			/*
			 * NN Pro: graphics = colorSepsConfig position ARTBOARDS (same names the Graphics tab
			 * rows use). No LIVE_ART layers and no 02 GRAPHICS folders to check.
			 */
			const positions = this.nnProContext?.colorSepsConfig?.positions;
			this.graphicOptions = Array.isArray(positions)
				? positions
					.filter((p: any) => p && String(p.artboard || '').trim() !== '')
					.map((p: any) => String(p.artboard).trim())
				: [];
			this.expandedGraphics.clear();
			this.graphicOptions.forEach((g) => this.expandedGraphics.add(g));
			await this.loadSeparationPaths();
			await this.checkGraphicsPositions();
			this.cdr.detectChanges();
			return;
		}

		this.isLoadingGraphics = true;
		try {
			const result = await this.controller.getGraphicsList();
			if (result.success && result.graphics && Array.isArray(result.graphics)) {
				this.graphicOptions = [...result.graphics];

				// Initialize expanded state for all graphics
				this.expandedGraphics.clear();
				this.graphicOptions.forEach((g) => this.expandedGraphics.add(g));

				await this.checkAllGraphicFolders();
				await this.loadSeparationPaths();

				if (this.teamCode && this.teamCode !== '' && this.versionDocumentPath) {
					await this.loadSeparations();
				}

				await this.checkGraphicsPositions();
				this.cdr.detectChanges();
			} else {
				this.graphicOptions = [];
				this.hasGraphicsPositions = false;
			}
		} catch (err) {
			console.error('[Separations] loadGraphicsList error:', err);
			this.graphicOptions = [];
			this.hasGraphicsPositions = false;
		} finally {
			this.isLoadingGraphics = false;
			this.cdr.detectChanges();
		}
	}

	async loadSeparationPaths(skipRefreshSeparations: boolean = false): Promise<void> {
		try {
			const result = await this.controller.loadSeparationPaths();
			if (!result) {
				this.separationPaths = {};
				return;
			}

			if (result.success && result.separationPaths) {
				this.separationPaths = result.separationPaths;
				const allEntries = Array.isArray(result.separationEntries) ? result.separationEntries : [];
				/*
				 * Separate same-profile groups are split off FIRST. Their styles must not reach the ordinary
				 * groups below — otherwise a separate "Fanatics_HSWB_Cotton: FM13" would also add FM13 to the
				 * ordinary Fanatics_HSWB_Cotton group (and to every graphic, since that list is document-wide).
				 * An older JSX returns no groupId, so everything stays ordinary, exactly as before.
				 */
				const entries = allEntries.filter((entry: any) => !String(entry?.groupId || '').trim());
				this.separateGroups = allEntries
					.filter((entry: any) => !!String(entry?.groupId || '').trim())
					.map((entry: any, index: number) => ({
						/* Offset so ids never collide with the index-based ids of the ordinary groups. */
						id: 100000 + index,
						profile: String(entry?.profileName || '').trim(),
						styles: Array.isArray(entry?.styleCodes)
							? Array.from(new Set<string>(entry.styleCodes.map((code: any) => String(code || '').trim()).filter(Boolean)))
							: [],
						colors: [],
						sepFileName: '',
						isCreated: !!entry?.separatedDocumentPath,
						groupId: String(entry.groupId).trim(),
						graphicScope: String(entry?.graphicName || '').trim()
					}));
				/* Per-graphic style lists: the host entries carry graphicName, so keep it (see stylesFor). */
				const byGraphic: { [graphicName: string]: { [profileName: string]: string[] } } = {};
				entries.forEach((entry: any) => {
					const graphic = String(entry?.graphicName || '').trim();
					const profile = String(entry?.profileName || '').trim();
					if (!graphic || !profile) {
						return;
					}
					const codes = Array.isArray(entry?.styleCodes)
						? entry.styleCodes.map((code: any) => String(code || '').trim()).filter(Boolean)
						: [];
					if (!byGraphic[graphic]) {
						byGraphic[graphic] = {};
					}
					byGraphic[graphic][profile] = Array.from(new Set<string>(codes));
				});
				this.xmpStylesByGraphic = byGraphic;
				const grouped: { [profile: string]: Set<string> } = {};
				entries.forEach((entry: any) => {
					const profile = String(entry?.profileName || '').trim();
					if (!profile) return;
					const styles = Array.isArray(entry?.styleCodes)
						? entry.styleCodes.map((s: any) => String(s || '').trim()).filter(Boolean)
						: [];
					if (!grouped[profile]) grouped[profile] = new Set<string>();
					styles.forEach((s: string) => grouped[profile].add(s));
				});
				this.xmpSeparationGroups = Object.keys(grouped).map((profile) => ({
					profile,
					styles: Array.from(grouped[profile])
				}));
				if (!skipRefreshSeparations && this.hasVersionDocument && this.teamCode) {
					this.loadSeparations();
				}
			} else {
				this.separationPaths = {};
				this.xmpSeparationGroups = [];
				this.separateGroups = [];
			}
		} catch (err) {
			console.error('[Separations] loadSeparationPaths error:', err);
			this.separationPaths = {};
			this.xmpSeparationGroups = [];
			this.separateGroups = [];
		} finally {
			this.cdr.detectChanges();
		}
	}

	async loadGraphicsData(): Promise<void> {
		try {
			const result = await this.controller.loadGraphicsData();
			if (
				result.success &&
				result.graphicsData &&
				Array.isArray(result.graphicsData) &&
				result.graphicsData.length > 0
			) {
				this.graphicsData = result.graphicsData;
			} else {
				this.loadGraphicsDataFromLocalStorage();
			}
		} catch (err) {
			this.loadGraphicsDataFromLocalStorage();
		} finally {
			this.cdr.detectChanges();
		}
	}

	private loadGraphicsDataFromLocalStorage(): void {
		try {
			const savedGraphics = localStorage.getItem('graphicsPositions');
			if (savedGraphics) {
				this.graphicsData = JSON.parse(savedGraphics);
			} else {
				this.graphicsData = [];
			}
		} catch (err) {
			this.graphicsData = [];
		}
	}

	async checkGraphicsPositions(): Promise<void> {
		try {
			const result = await this.controller.loadGraphicsData();
			if (
				result.success &&
				result.graphicsData &&
				Array.isArray(result.graphicsData) &&
				result.graphicsData.length > 0
			) {
				const graphicsData = result.graphicsData;
				this.hasGraphicsPositions = graphicsData.some((g: any) => g.position && g.position.trim() !== '');
			} else {
				this.checkGraphicsPositionsFromLocalStorage();
			}
		} catch (err) {
			this.checkGraphicsPositionsFromLocalStorage();
		} finally {
			this.cdr.detectChanges();
		}
	}

	private checkGraphicsPositionsFromLocalStorage(): void {
		try {
			const savedGraphics = localStorage.getItem('graphicsPositions');
			if (savedGraphics) {
				const graphicsData = JSON.parse(savedGraphics);
				this.hasGraphicsPositions = graphicsData.some((g: any) => g.position && g.position.trim() !== '');
			} else {
				this.hasGraphicsPositions = false;
			}
		} catch (err) {
			this.hasGraphicsPositions = false;
		}
	}

	private upsertSeparationGroupInList(
		list: Separation[],
		profileName: string,
		styleCode: string
	): Separation[] {
		const normalizedProfile = String(profileName || '').trim() || 'Unknown Profile';
		const normalizedStyle = String(styleCode || '').trim();
		if (!normalizedStyle) return list;
		const existingIndex = list.findIndex((s) => String(s.profile || '').trim() === normalizedProfile);
		if (existingIndex >= 0) {
			return list.map((item, idx) => {
				if (idx !== existingIndex) return item;
				const nextStyles = Array.from(new Set([...(item.styles || []), normalizedStyle]));
				return { ...item, styles: nextStyles };
			});
		}
		const nextId = list.length === 0 ? 1 : Math.max(...list.map((s) => s.id || 0)) + 1;
		return [
			...list,
			{
				id: nextId,
				profile: normalizedProfile,
				styles: [normalizedStyle],
				colors: [],
				sepFileName: '',
				isCreated: false
			}
		];
	}

	/*
	 * Combine the Styles.xlsx-derived groups (`base`) with the groups recorded on the document
	 * (`groups`, from LEAPSeparationProfileData). This is a UNION and stays one: it answers "which
	 * profile groups exist on this document", which is a document-level question.
	 *
	 * It deliberately does NOT decide which styles a group shows for a given graphic — that is
	 * per-graphic and lives in `xmpStylesByGraphic` / `stylesFor()`. An earlier attempt to make the
	 * recorded list win HERE fixed removals but leaked them across graphics, because these groups are
	 * rendered under every graphic ("I add one style back for one graphic, but it adds to all
	 * graphics", 2026-09-28).
	 */
	private mergeSeparationGroups(base: Separation[], groups: XmpSeparationGroup[]): Separation[] {
		let merged = [...(base || [])];
		(groups || []).forEach((group) => {
			const profile = String(group?.profile || '').trim();
			const styles = Array.isArray(group?.styles) ? group.styles : [];
			styles.forEach((styleCode) => {
				merged = this.upsertSeparationGroupInList(merged, profile, styleCode);
			});
		});
		return merged;
	}

	/*
	 * Styles recorded ON THIS DOCUMENT, per graphic and per profile, from LEAPSeparationProfileData.
	 *
	 * The XMP is already per graphic — an entry is keyed graphicName + profileName, and
	 * updateSeparationProfileDataEntry matches on both. The panel simply threw the graphic away when
	 * it grouped the entries, so every graphic rendered one shared style list and an edit to one
	 * graphic appeared on all of them.
	 */
	private xmpStylesByGraphic: { [graphicName: string]: { [profileName: string]: string[] } } = {};

	/**
	 * Style codes a profile group shows FOR ONE GRAPHIC: what that graphic has recorded for this
	 * profile, falling back to the group's document-level list when it has no entry yet — so a
	 * graphic that has never been separated still shows the Styles.xlsx mapping, as before.
	 */
	stylesFor(separation: Separation, graphicName: string): string[] {
		/* A separate group belongs to one graphic and carries its own list. */
		if (separation?.groupId) {
			return separation.styles || [];
		}
		const recorded = this.xmpStylesByGraphic[String(graphicName || '')];
		const profile = String(separation?.profile || '').trim();
		const own = recorded ? recorded[profile] : null;
		if (own && own.length > 0) {
			return own;
		}
		return separation?.styles || [];
	}

	/** A group by id — ordinary or separate. Every action that receives an id must use this. */
	private findSeparationById(id: number): Separation | undefined {
		return this.separations.find((s) => s.id === id) || this.separateGroups.find((s) => s.id === id);
	}

	/** The groups shown under one graphic: the document-wide ones, then that graphic's separate groups. */
	separationsFor(graphicName: string): Separation[] {
		const g = String(graphicName || '').trim();
		return [...this.separations, ...this.separateGroups.filter((sep) => sep.graphicScope === g)];
	}

	/** Record one graphic's style list for a profile so an edit shows up without waiting for a reload. */
	private setStylesFor(graphicName: string, profileName: string, styleCodes: string[]): void {
		const graphic = String(graphicName || '');
		const profile = String(profileName || '').trim();
		if (!graphic || !profile) {
			return;
		}
		if (!this.xmpStylesByGraphic[graphic]) {
			this.xmpStylesByGraphic[graphic] = {};
		}
		this.xmpStylesByGraphic[graphic][profile] = Array.from(
			new Set((styleCodes || []).map((code) => String(code || '').trim()).filter(Boolean))
		);
	}

	/*
	 * Standalone (non-LEAP) jobs recorded on the active document's XMP at Export
	 * (`LEAPStandaloneJobs`, written by writeStandaloneJobToXmp).
	 *
	 * A source document can hold SEVERAL jobs — one per selection/position the user exported — so they
	 * are listed one row per job, mirroring how the LEAP tab lists a row per graphic position. Newest
	 * last, as recorded.
	 *
	 * Entirely separate from `separations` (the LEAP list, driven by teamCode + Styles.xlsx): keeping
	 * the two lists apart is what guarantees a standalone document cannot alter LEAP behaviour, and vice
	 * versa. Best-effort — an older host build without the handler simply yields no rows.
	 */
	private async loadStandaloneJobs(): Promise<void> {
		this.standaloneJobs = [];
		try {
			if (this.isRunningInBrowser || typeof this.controller.readStandaloneJobsFromXmp !== 'function') {
				return;
			}
			const res: any = await this.controller.readStandaloneJobsFromXmp();
			if (res && res.success && Array.isArray(res.jobs)) {
				this.standaloneJobs = res.jobs.filter((j: any) => j && typeof j === 'object');
			}
		} catch (err) {
			console.warn('[Separations] Could not read standalone jobs from XMP:', err);
			this.standaloneJobs = [];
		}
	}

	/*
	 * Generate the separation for a recorded standalone job. Opens the standalone form modal
	 * pre-filled from the job (the artwork was already exported when the job was created, so only
	 * Generate remains). Routed through the shell hook so the generate pipeline stays in ONE place
	 * rather than being duplicated here.
	 */
	/*
	 * The standalone job the Add Separation dialog was opened for; null when the dialog belongs to the
	 * LEAP flow. Set so confirmAddSeparationDialog can branch without duplicating the whole handler.
	 */
	private addSeparationStandaloneJob: any = null;

	/*
	 * Add Separation for a standalone job: the SAME exported .ai separated under another profile/style.
	 * Reuses the LEAP dialog — only the persistence differs (a new LEAPStandaloneJobs entry rather than
	 * a LEAPSeparationProfileData row).
	 */
	async handleAddStandaloneSeparation(job: any): Promise<void> {
		if (!job) return;
		/*
		 * Open FIRST, load the style catalogue after.
		 *
		 * ensureStyleCatalogOptionsLoaded() was awaited before opening, so anything it threw — or its
		 * fallback path, which needs a teamCode that a non-LEAP document does not have — left the dialog
		 * unopened and the click looking dead. The catalogue only populates a picker inside the dialog, so
		 * it is not a precondition for showing it.
		 */
		this.addSeparationStandaloneJob = job;
		this.addSeparationDialogGraphicName = this.getStandaloneJobTitle(job);
		this.addSeparationDialogOpen = true;
		this.cdr.detectChanges();
		try {
			await this.ensureStyleCatalogOptionsLoaded();
		} catch (err) {
			console.warn('[Separations] Style catalog load failed for standalone Add Separation:', err);
		} finally {
			/* Never leave the dialog stuck in its loading state if the loader bailed early. */
			this.isLoadingAddSeparationDialog = false;
			this.cdr.detectChanges();
		}
	}

	/* Two-stage for standalone rows — same buttons as the LEAP rows. */
	prepareStandaloneJob(job: any): void {
		const hook = (window as any).__LEAP_STANDALONE__;
		if (hook && typeof hook.openWithJob === 'function') {
			hook.openWithJob({ ...job, autoStage: 'prepare' });
		}
	}

	generateStandaloneJob(job: any): void {
		const hook = (window as any).__LEAP_STANDALONE__;
		if (hook && typeof hook.openWithJob === 'function') {
			/*
			 * Run the stage immediately rather than showing the form. The form component stays mounted
			 * (tab contents are kept alive), so this needs no tab switch.
			 * LEGACY single-shot (autoGenerate: true) is intentionally no longer sent — Generate requires
			 * Prepare first; the form still honours autoGenerate if something else sends it.
			 */
			hook.openWithJob({ ...job, autoStage: 'generate' });
		}
	}

	/*
	 * Standalone jobs grouped by GRAPHIC, mirroring the LEAP list: one section header (and one
	 * "Add Separation..." link) with profile rows underneath.
	 *
	 * Do NOT key on exportedFilePath first. Done-flow jobs have an empty path, while Export / Add
	 * Separation clones keep a path — the same FRONT then became two sections and two links. Position
	 * (then graphic name, then exported file basename) is the graphic identity both flows share.
	 */
	get standaloneJobGroups(): Array<{ key: string; title: string; jobs: any[] }> {
		const groups: Array<{ key: string; title: string; jobs: any[] }> = [];
		const byKey: { [key: string]: { key: string; title: string; jobs: any[] } } = {};
		for (const job of this.standaloneJobs) {
			const key = this.standaloneJobGroupKey(job);
			if (!byKey[key]) {
				byKey[key] = {
					key,
					title: this.getStandaloneJobTitle(job) || String((job && job.graphicName) || 'Graphic'),
					jobs: []
				};
				groups.push(byKey[key]);
			}
			byKey[key].jobs.push(job);
		}
		return groups;
	}

	/*
	 * standaloneJobGroups builds NEW group objects on every change detection, so without a trackBy the
	 * rows were destroyed and re-created each time — an open 3-dots menu closed the moment it opened.
	 */
	trackStandaloneGroup(_index: number, group: { key: string }): string {
		return group.key;
	}

	trackStandaloneJob(_index: number, job: any): string {
		return [job?.position, job?.profileName, job?.styleCode, job?.exportedFilePath, job?.separatedDocumentPath]
			.map((v) => String(v || '')).join('|');
	}

	private standaloneJobGroupKey(job: any): string {
		const position = String((job && job.position) || '').trim().toUpperCase();
		if (position) return 'pos:' + position;
		const graphicName = String((job && job.graphicName) || '').trim().toUpperCase();
		if (graphicName) return 'name:' + graphicName;
		const fileName = String((job && job.exportedFileName) || '').trim();
		if (fileName) return 'file:' + fileName.toUpperCase();
		const path = String((job && job.exportedFilePath) || '').trim();
		if (path) {
			const base = path.split(/[/\\]/).pop() || path;
			return 'file:' + base.toUpperCase();
		}
		return '(unknown)';
	}

	/** Row label for a standalone job: the position is its identity, as in the LEAP flow. */
	getStandaloneJobTitle(job: any): string {
		const pos = (job && job.position ? String(job.position) : '').trim();
		return pos || (job && job.exportedFileName ? String(job.exportedFileName) : 'Standalone graphic');
	}

	/*
	 * Garment colour CODES for the row's "Colors:" line — the same thing the LEAP list shows there
	 * (getGraphicColors returns codes, e.g. "127A", not ink names).
	 *
	 * A standalone job's Color Code (`garmentColorCode`, the form field the user edits).
	 * NOTE this is deliberately NOT `job.colors` — those are the decoration INK names extracted from the
	 * artwork (e.g. "PANTONE 1235 C"), which is a different thing and belongs to the plate list.
	 */
	getStandaloneJobColors(job: any): string[] {
		if (!job) return [];
		const single = job.garmentColorCode != null ? String(job.garmentColorCode).trim() : '';
		return single ? [single] : [];
	}

	private buildSeparationsFromXmpGroups(): Separation[] {
		const fallbackList = this.mergeSeparationGroups([], this.xmpSeparationGroups);
		return fallbackList.map((item, index) => ({
			...item,
			id: index + 1
		}));
	}

	loadSeparations(): void {
		const logPrefix = '[Separations] Profile generation:';
		if (this.isRunningInBrowser) {
			return;
		}

		/* Refresh the per-document suppression list; re-filter in place when it arrives. */
		this.controller.getSuppressedSeparationProfiles().then((profiles) => {
			this.suppressedProfiles = profiles || [];
			if (this.suppressedProfiles.length && this.separations.length) {
				this.separations = this.filterSuppressedGroups(this.separations);
				this.cdr.detectChanges();
			}
		});

		if (!this.isNNProDoc && (!this.teamCode || this.teamCode === '')) {
			console.log(logPrefix, 'Skipped – missing teamCode:', this.teamCode || '(empty)');
			this.separations = this.filterSuppressedGroups(this.buildSeparationsFromXmpGroups());
			this.allTeamStyleCodes = [];
			if (this.separations.length > 0) {
				console.log(logPrefix, 'Fallback – using XMP separation groups only:', this.separations);
			}
			this.cdr.detectChanges();
			return;
		}

		console.log(logPrefix, 'Inputs – teamCode:', this.teamCode, '| versionDocumentPath:', this.versionDocumentPath, this.isNNProDoc ? '| NN Pro (style codes from player row)' : '');
		this.isLoadingSeparations = true;

		/* NN Pro: style codes come straight from the product's player row, not the BATCH excel.
		   The rest of the chain (Styles.xlsx profile lookup, grouping, XMP merge) is unchanged. */
		const styleCodesSource: Promise<any> = this.isNNProDoc
			? Promise.resolve({ success: true, styleCodes: this.nnProStyleCodes() })
			: this.controller.getStyleCodesFromExcel(this.teamCode, this.versionDocumentPath || undefined);

		styleCodesSource
			.then((styleResult) => {
				if (!styleResult.success || !styleResult.styleCodes || styleResult.styleCodes.length === 0) {
					console.warn(logPrefix, 'Step 1 – Style codes: missing or failed. success:', styleResult?.success, '| count:', styleResult?.styleCodes?.length ?? 0, '| error:', styleResult?.error ?? 'none');
					this.separations = this.buildSeparationsFromXmpGroups();
					this.allTeamStyleCodes = [];
					if (this.separations.length > 0) {
						console.log(logPrefix, 'Fallback – rendering XMP separation groups because style codes are unavailable:', this.separations);
					}
					// Keep existing Styles.xlsx catalog for Add Separation search.
					this.isLoadingSeparations = false;
					this.cdr.detectChanges();
					return;
				}

				const styleCodes = styleResult.styleCodes;
				this.allTeamStyleCodes = [...styleCodes];
				console.log(logPrefix, 'Step 1 – Style codes from Excel:', styleCodes.length, 'codes:', styleCodes);

				return this.controller.getProfileNamesFromExcel(styleCodes).then((profileResult) => {
					if (!profileResult.success || !profileResult.profileMap) {
						console.warn(logPrefix, 'Step 2 – Profile names: missing or failed. success:', profileResult?.success, '| error:', profileResult?.error ?? 'none');
						this.separations = this.buildSeparationsFromXmpGroups();
						// Keep style search usable in Add Separation even when profile mapping fails.
						this.styleCatalogOptions = styleCodes.map((styleCode: string) => ({
							styleCode: String(styleCode || '').trim(),
							profileName: 'Unknown Profile'
						}));
						if (this.separations.length > 0) {
							console.log(logPrefix, 'Fallback – rendering XMP separation groups because profile mapping is unavailable:', this.separations);
						}
						this.isLoadingSeparations = false;
						this.cdr.detectChanges();
						return;
					}

					const profileMap = profileResult.profileMap;
					/* TEAMOUT-SCOPE PERSISTENCE — parked, see docs/TODO.md.
					this.applyTeamoutOverrides(profileMap, styleCodes);
					*/
					this.styleCatalogOptions = styleCodes.map((styleCode: string) => ({
						styleCode: String(styleCode || '').trim(),
						profileName: String(profileMap[styleCode] || 'Unknown Profile').trim()
					}));
					const styleCodesWithProfile: string[] = [];
					const styleCodesMissingProfile: string[] = [];
					styleCodes.forEach((sc: string) => {
						const name = profileMap[sc];
						if (name && name !== 'Unknown Profile') {
							styleCodesWithProfile.push(sc);
						} else {
							styleCodesMissingProfile.push(sc);
						}
					});
					console.log(logPrefix, 'Step 2 – Profile map from Styles.xlsx: found for', styleCodesWithProfile.length, 'style codes:', Object.fromEntries(styleCodesWithProfile.map((sc) => [sc, profileMap[sc]])));
					if (styleCodesMissingProfile.length > 0) {
						console.warn(logPrefix, 'Step 2 – Style codes with no profile (will show as "Unknown Profile"):', styleCodesMissingProfile);
					}

					const profileGroups: { [key: string]: string[] } = {};
					styleCodes.forEach((styleCode: string) => {
						const profileName = profileMap[styleCode] || 'Unknown Profile';
						if (!profileGroups[profileName]) {
							profileGroups[profileName] = [];
						}
						profileGroups[profileName].push(styleCode);
					});
					console.log(logPrefix, 'Step 3 – Profile groups (profile → style codes):', profileGroups);

					const separationsList = Object.keys(profileGroups).map((profileName, index) => ({
						id: index + 1,
						profile: profileName,
						styles: profileGroups[profileName],
						colors: [],
						sepFileName: '',
						isCreated: false
					}));

					console.log(logPrefix, 'Step 4 – Generated separations:', separationsList.length, 'profiles:', separationsList.map((s) => ({ id: s.id, profile: s.profile, styles: s.styles })));
					this.separations = this.filterSuppressedGroups(
						this.mergeSeparationGroups(separationsList, this.xmpSeparationGroups)
					);
					this.isLoadingSeparations = false;
					this.cdr.detectChanges();
				});
			})
			.catch((err) => {
				console.error(logPrefix, 'Error loading separations:', err);
				this.separations = this.buildSeparationsFromXmpGroups();
				this.allTeamStyleCodes = [];
				if (this.separations.length > 0) {
					console.log(logPrefix, 'Fallback – rendering XMP separation groups after error:', this.separations);
				}
				// Keep existing Styles.xlsx catalog for Add Separation search.
				this.isLoadingSeparations = false;
				this.cdr.detectChanges();
			});
	}

	getGraphicColors(graphicName: string): string[] {
		if (!graphicName || this.graphicsData.length === 0) {
			return [];
		}
		const graphic = this.graphicsData.find((g: any) => g.name === graphicName);
		if (graphic && graphic.colors !== undefined) {
			if (graphic.colors === null) {
				return this.availableColors;
			}
			if (graphic.colors.length === 0) {
				return [];
			}
			return graphic.colors;
		}
		return [];
	}

	/** Distress flag from Organize Graphics (drives Profiles.json Distress Y/N lookup). */
	private getGraphicDistress(graphicName: string): boolean {
		const graphic = this.graphicsData.find((g: any) => g && g.name === graphicName);
		return !!(graphic && graphic.distress);
	}

	/* ----- Two-stage button state (see runSeparationStage) ----- */

	/*
	 * Illustrator selection state, so the Prepare button can read "Prepare for Seps from Selection"
	 * while something is selected. EVENT-DRIVEN via AIEvent.ART_SELECTION_CHANGED (same
	 * AIEventAdapter pattern as the Plates tab's swatch-change listener); the Graphics-tab 700ms
	 * poll remains only as the fallback when the host adapter is unavailable. Either way the label
	 * is cosmetic — the flag actually sent to the host is re-checked fresh at click time.
	 */
	hasIllustratorSelection = false;
	private selectionPollInterval: any = null;
	private selectionEventAdapter: any = null;
	private selectionEventHandler: ((evt: any) => void) | null = null;
	private selectionEventType: string | null = null;
	private selectionRefreshDebounce: any = null;

	private startSelectionTracking(): void {
		if (this.isRunningInBrowser) return;
		if (this.registerArtSelectionChangedListener()) {
			this.refreshSelectionState();
			return;
		}
		this.startSelectionPolling();
	}

	private registerArtSelectionChangedListener(): boolean {
		try {
			/* Same dual lookup as the Plates tab's swatch listener: the adapter script may land as a
			   bare global rather than a window property depending on bundle evaluation. */
			const resolveGlobal = (name: string): any => {
				const w = window as any;
				if (w[name]) { return w[name]; }
				try {
					// eslint-disable-next-line no-new-func
					const v = Function('try{return typeof ' + name + '!=="undefined"?' + name + ':undefined}catch(e){return undefined}')();
					return v || undefined;
				} catch (e) {
					return undefined;
				}
			};
			const AIEventAdapterRef = resolveGlobal('AIEventAdapter');
			const AIEventRef = resolveGlobal('AIEvent');
			if (
				!AIEventAdapterRef ||
				!AIEventRef ||
				typeof AIEventAdapterRef.getInstance !== 'function' ||
				!AIEventRef.ART_SELECTION_CHANGED
			) {
				console.warn('[SEPARATIONS] AIEventAdapter unavailable; falling back to selection polling');
				return false;
			}
			const handler = (_evt: any) => {
				/* Marquee drags / multi-selects fire in bursts — collapse them into one count query. */
				if (this.selectionRefreshDebounce) {
					clearTimeout(this.selectionRefreshDebounce);
				}
				this.selectionRefreshDebounce = setTimeout(() => this.refreshSelectionState(), 150);
			};
			const adapter = AIEventAdapterRef.getInstance();
			adapter.addEventListener(AIEventRef.ART_SELECTION_CHANGED, handler);
			this.selectionEventAdapter = adapter;
			this.selectionEventHandler = handler;
			this.selectionEventType = AIEventRef.ART_SELECTION_CHANGED;
			console.log('[SEPARATIONS] Subscribed to art selection event:', this.selectionEventType);
			return true;
		} catch (err) {
			console.warn('[SEPARATIONS] Failed to subscribe to art selection event:', err);
			return false;
		}
	}

	private stopSelectionTracking(): void {
		try {
			if (
				this.selectionEventAdapter &&
				this.selectionEventHandler &&
				this.selectionEventType &&
				typeof this.selectionEventAdapter.removeEventListener === 'function'
			) {
				this.selectionEventAdapter.removeEventListener(this.selectionEventType, this.selectionEventHandler);
			}
		} catch (e) {
			/* no-op */
		}
		this.selectionEventAdapter = null;
		this.selectionEventHandler = null;
		this.selectionEventType = null;
		if (this.selectionRefreshDebounce) {
			clearTimeout(this.selectionRefreshDebounce);
			this.selectionRefreshDebounce = null;
		}
		this.stopSelectionPolling();
	}

	private startSelectionPolling(): void {
		if (this.isRunningInBrowser || this.selectionPollInterval) return;
		this.refreshSelectionState();
		this.selectionPollInterval = setInterval(() => this.refreshSelectionState(), 700);
	}

	private stopSelectionPolling(): void {
		if (this.selectionPollInterval) {
			clearInterval(this.selectionPollInterval);
			this.selectionPollInterval = null;
		}
	}

	private refreshSelectionState(): void {
		this.controller
			.getSelectionCount()
			.catch(() => 0)
			.then((count) => {
				const has = count > 0;
				if (has !== this.hasIllustratorSelection) {
					this.hasIllustratorSelection = has;
					this.cdr.detectChanges();
				}
			});
	}

	/** "preparedForSeps" | "separated" | "" for the ACTIVE document, from checkSeparatedDocument. */
	get separationStatus(): string {
		return String((this.separatedDocInfo as any)?.separationStatus || '');
	}

	/** Active document is a SEP doc that was prepared but not yet generated. */
	get isPreparedSepDoc(): boolean {
		return this.isSeparatedDoc && this.separationStatus === 'preparedForSeps';
	}

	/** Graphic recorded at Prepare — what Generate will run on. */
	get preparedGraphicName(): string {
		const ctx = (this.separatedDocInfo as any)?.preparedContext;
		return ctx && ctx.graphicName ? String(ctx.graphicName) : '';
	}

	/**
	 * Generate from the prepared SEP document (it is the active document; no separation row context
	 * is needed — the host reads everything back from the document's XMP).
	 */
	handleGenerateFromPreparedDoc(): void {
		const graphicName = this.preparedGraphicName;
		if (!graphicName) {
			this.reportFailure('separation-generate', 'Prepared graphic not recorded on this document — run Prepare for Seps again.');
			return;
		}
		this.leapSepsLog.logClick('Generate separation (from prepared)', { graphicName });
		const meta: any = (this.separatedDocInfo as any)?.profileMetaData || null;
		const styleCodes: string[] = meta && Array.isArray(meta.styleCodes) ? meta.styleCodes : [];
		const ctx: any = (this.separatedDocInfo as any)?.preparedContext || {};
		/*
		 * Standalone (Non-LEAP) prepared docs are generated by the standalone host script; LEAP ones by
		 * handleGenerateFromPrepared. Both read their context from the SEP document's XMP.
		 */
		const run: Promise<any> = ctx.standalone
			? this.controller.generateStandaloneSeparation({
				graphicName,
				styleCodes,
				profileMetadata: meta,
				jsonData: {},
				exportedFilePath: String(ctx.exportedFilePath || ''),
				stage: 'generate'
			})
			: this.controller.generateFromPrepared(graphicName, styleCodes, meta);
		run
			.then((result: any) => {
				if (result?.success) {
					this.dataIssues.clear('separation-generate');
					const tabNavigation = (window as any).__LEAP_TAB_NAVIGATION__;
					if (tabNavigation && typeof tabNavigation.navigateToTab === 'function') {
						tabNavigation.navigateToTab(2);
						setTimeout(() => {
							if ((window as any).__LEAP_SEPARATION_COLORS_REFRESH__) {
								(window as any).__LEAP_SEPARATION_COLORS_REFRESH__();
							}
						}, 500);
					}
					this.refreshData();
				} else {
					const message = result?.error || 'Generate failed. See today\'s log in Documents/LEAP Settings/Logs/LEAP_Seps.';
					this.leapSepsLog.logError('Separations', message, result);
					this.reportFailure('separation-generate', message);
				}
			})
			.catch((err: any) => {
				this.leapSepsLog.logError('Separations', err);
				this.reportFailure('separation-generate', err?.message || String(err));
			});
	}

	/*
	 * Fill the prepared SEP document's printed PG Ink table + GRID INFO BOX from what the profile
	 * already tells us — DOCUMENT-ONLY preview so the sheet does not sit full of [Token]s and empty
	 * rows between Prepare and Generate. The Plates tab stays "not generated yet", and Generate
	 * rewrites this table from the REAL plates (sequence, edits, renames — all final there).
	 *
	 * First pass is deliberately simple: the enabled White UB passes on top (pass 1, 2, 3… — the same
	 * print order the Plates tab shows), then one row per graphic ink (profile colorMesh + flags).
	 * UB rows use profile meshes and custom names when the profile has them. NO second-hit rows —
	 * an "X 2" swatch with no plate behind it raises "ye swatch kahan se aaya" instead of helping.
	 *
	 * Best-effort: a prefill failure must never fail the Prepare (log only).
	 */
	private async prefillSepTableAfterPrepare(profileInfo: any, profileMetadata: any): Promise<void> {
		try {
			if (this.isRunningInBrowser) return;
			/*
			 * INKS COME FROM THE PREPARED DOCUMENT'S SPOT SWATCHES — the pasted live art brings its ink
			 * spots into the SEP doc. The first version used getGraphicColors(), which returns GARMENT
			 * colorway codes ("00A"/"127A"), and the grid promptly reported
			 * "Swatch '00A' not found for group '1'". Template spots that are not inks are filtered:
			 * [Registration]-style bracket names, GARMENT, every White-UB variant (incl. custom names),
			 * Choke and Blocker.
			 */
			const allSpots = await this.controller.getSpotColorSwatches();
			const inks = (allSpots || [])
				.map((c) => String(c || '').trim())
				.filter((name) =>
					!!name &&
					!name.startsWith('[') &&
					name.toUpperCase() !== 'GARMENT' &&
					!/white\s*ub/i.test(name) &&
					name.toUpperCase() !== 'CHOKE' &&
					name.toUpperCase() !== 'BLOCKER'
				);
			if (inks.length === 0) {
				console.log('[SEPARATIONS] prefill skipped - no ink spot swatches in the prepared document');
				return;
			}
			const colorMesh = profileInfo?.colorMesh != null && String(profileInfo.colorMesh).trim() !== ''
				? String(profileInfo.colorMesh)
				: '110';
			const micron = profileInfo?.micron != null && String(profileInfo.micron).trim() !== ''
				? String(profileInfo.micron)
				: 'NA';
			const flash = !!profileInfo?.flash;
			const cool = !!profileInfo?.cool;
			const wb = !!profileInfo?.wb;

			/*
			 * White UB passes FIRST, ascending (pass 1, 2, 3…) — the Plates tab prints Blocker →
			 * White UBs → inks (sortColorRowsWithWhiteUBAtBottom), so the prefilled table shows the
			 * same order the plates will.
			 */
			const rows: any[] = [];
			const enabled: boolean[] = Array.isArray(profileMetadata?.underbaseEnabled)
				? profileMetadata.underbaseEnabled
				: [true, false, false, false];
			const meshes: string[] = Array.isArray(profileMetadata?.underbaseMeshes)
				? profileMetadata.underbaseMeshes
				: [];
			const names: string[] = Array.isArray(profileMetadata?.underbaseNames)
				? profileMetadata.underbaseNames
				: [];
			for (let pass = 0; pass < enabled.length; pass++) {
				if (!enabled[pass]) continue;
				const name = String(names[pass] || '').trim() || (pass === 0 ? 'White UB' : 'White UB ' + (pass + 1));
				rows.push({
					colorName: name,
					swatchName: name,
					mesh: String(meshes[pass] || '').trim() || colorMesh,
					micron,
					flash,
					cool,
					wb,
					hex: null,
					type: 'separation'
				});
			}

			for (const ink of inks) {
				rows.push({
					colorName: ink,
					swatchName: ink,
					mesh: colorMesh,
					micron,
					flash,
					cool,
					wb,
					hex: null,
					type: 'separation'
				});
			}

			const separationData = rows.map((row, index) => ({ seq: index + 1, ...row }));
			this.controller
				.updateSepTable(separationData)
				.then((res: any) => {
					this.leapSepsLog.logInfo(
						'Separations',
						'INFO BOX prefilled after Prepare: ' + separationData.length + ' row(s) (' +
						inks.length + ' ink(s) + ' + (separationData.length - inks.length) + ' UB)' +
						(res?.errors?.length ? ' with ' + res.errors.length + ' warning(s)' : '')
					);
				})
				.catch((err: any) => {
					this.leapSepsLog.logWarn('Separations', 'INFO BOX prefill failed: ' + (err?.message || err));
				});
		} catch (e: any) {
			this.leapSepsLog.logWarn('Separations', 'INFO BOX prefill error: ' + (e?.message || e));
		}
	}

	/*
	 * Two-stage separation. The separation row shows TWO buttons:
	 *   Prepare for Seps      (version document active)  -> host creates the SEP doc with LIVE art,
	 *                                                        status "preparedForSeps", leaves it open
	 *   Generate Separations  (prepared SEP doc active)   -> host splits the art as the user left it,
	 *                                                        status "separated", Plates tab opens
	 * Generate WITHOUT Prepare is no longer possible — the legacy single-shot call stays in the code
	 * (controller.performSeparation) but is not invoked from here.
	 */
	handlePrepareForSeps(separationId: number, graphicName: string): void {
		/*
		 * NN Pro products go through the STANDALONE pipeline — the LEAP host prepare needs the
		 * teamout folder tree + team JSON, which an NN Pro product does not have. The standalone
		 * flow needs neither (Charu, 2026-09-02).
		 */
		if (this.isNNProDoc) {
			this.openStandaloneFormForNNProGroup(separationId, graphicName);
			return;
		}
		/*
		 * Fresh selection check at click time (the polled hasIllustratorSelection only drives the
		 * label): something selected -> Prepare from Selection; nothing -> Prepare from the version
		 * document's SIZED_ART/SIZED_GRAPHICS/<graphic> item.
		 */
		/*
		 * Re-prepare: this row already has its SEP file (e.g. one made by Duplicate). Prepare rebuilds it
		 * from the artwork, so confirm first, and then replace THAT file instead of writing a second one.
		 */
		const separation = this.findSeparationById(separationId);
		const existingPath = separation ? this.getSeparationPath(separation, graphicName) : null;
		if (existingPath && this.sepFileExists(existingPath)) {
			this.reprepareTarget = { separationId, graphicName, path: existingPath };
			this.cdr.detectChanges();
			return;
		}
		this.startPrepareForSeps(separationId, graphicName);
	}

	/* True when the row's Prepare button acts as Re-prepare (its SEP file is on disk). */
	isReprepare(separation: Separation, graphicName: string): boolean {
		return !this.isNNProDoc && this.sepFileExists(this.getSeparationPath(separation, graphicName));
	}

	reprepareTarget: { separationId: number; graphicName: string; path: string } | null = null;

	get reprepareMessage(): string {
		const t = this.reprepareTarget;
		if (!t) return '';
		return (
			'"' + this.getFileNameFromPath(t.path) + '" will be rebuilt from the artwork and replaced. ' +
			'Changes made in that file (including a resize done by Duplicate) are lost; the saved scale for ' +
			'this row is applied again. Continue?'
		);
	}

	confirmReprepare(): void {
		const t = this.reprepareTarget;
		this.reprepareTarget = null;
		this.leapSepsLog.logClick('Re-prepare confirmed', t ? { graphicName: t.graphicName, file: this.getFileNameFromPath(t.path) } : {});
		if (t) this.startPrepareForSeps(t.separationId, t.graphicName, t.path);
		this.cdr.detectChanges();
	}

	cancelReprepare(): void {
		this.reprepareTarget = null;
		this.cdr.detectChanges();
	}

	private startPrepareForSeps(separationId: number, graphicName: string, overwriteSeparationPath?: string): void {
		const countPromise = this.isRunningInBrowser
			? Promise.resolve(0)
			: this.controller.getSelectionCount().catch(() => 0);
		countPromise.then((count) => {
			this.runSeparationStage('prepare', separationId, graphicName, count > 0, overwriteSeparationPath);
		});
	}

	handleGenerateSeparations(separationId: number, graphicName: string): void {
		this.runSeparationStage('generate', separationId, graphicName);
	}

	private runSeparationStage(
		stage: 'prepare' | 'generate',
		separationId: number,
		graphicName: string,
		prepareFromSelection = false,
		overwriteSeparationPath?: string
	): void {
		if (!graphicName) {
			return;
		}

		const separation = this.findSeparationById(separationId);
		if (!separation) {
			return;
		}

		this.leapSepsLog.logClick(
			stage === 'prepare'
				? (prepareFromSelection ? 'Prepare for Seps from Selection' : 'Prepare for Seps')
				: 'Generate separation',
			{
				separationId,
				graphicName,
				profile: separation.profile,
				styles: separation.styles
			}
		);

		/* This graphic's styles, not the document-level group list (see stylesFor). */
		const styleCodes = this.stylesFor(separation, graphicName);
		const profileName = separation.profile || '';
		const graphicColors = this.getGraphicColors(graphicName);
		const graphicDistress = this.getGraphicDistress(graphicName);
		const profileLookupOptions = { distress: graphicDistress };

		/* Captured for the INFO-BOX prefill after a successful Prepare (see prefillSepTableAfterPrepare). */
		let preparedProfileInfo: any = null;
		let preparedProfileMetadata: any = null;
		/* Saved graphic scale for this group (percent of original), applied after Prepare. */
		let prepareScalePercent: number | null = null;

		const getProfileCodeAndCreateSeparation = async () => {
			let profileCode = null;
			let profileInfo: any = null;

			if (profileName && !this.isRunningInBrowser) {
				try {
					const result = await this.controller.getProfileCodeFromName(profileName, profileLookupOptions);

					if (result && result.success && result.profileCode) {
						profileCode = result.profileCode;
					} else {
					}
				} catch (err) { }

				try {
					const profileLookupKey = profileCode || profileName;
					if (profileLookupKey) {
						const profileInfoResult = await this.controller.getProfileInformation(
							profileLookupKey,
							profileLookupOptions
						);
						console.log('[SEPARATIONS][UB_DEBUG] getProfileInformation result for', profileLookupKey, 'distress:', graphicDistress, ':', profileInfoResult);
						if (profileInfoResult && profileInfoResult.success && profileInfoResult.profileInfo) {
							profileInfo = profileInfoResult.profileInfo;
						}
					}
				} catch (profileInfoErr) { }
			}

			let artistName = '';
			let artistInitials = '';
			let sepsTemplateFileName = '';
			if (!this.isRunningInBrowser) {
				try {
					const gs = await this.controller.loadGeneralSettings();
					if (gs?.success && gs?.data) {
						artistName = gs.data.artistName != null ? String(gs.data.artistName) : '';
						artistInitials = gs.data.artistInitials != null ? String(gs.data.artistInitials) : '';
						sepsTemplateFileName =
							gs.data.sepsTemplateFileName != null ? String(gs.data.sepsTemplateFileName).trim() : '';
					}
				} catch (err) { }
			}

			const graphicData = this.graphicsData.find((g: any) => g && g.name === graphicName);
			const position = (graphicData && graphicData.position && String(graphicData.position).trim())
				? String(graphicData.position).trim()
				: '';

			// Resolve body color from first color code via COLOR_CODE_LOOKUP.xlsx (same folder as Styles.xlsx)
			let bodyColorData: any = null;
			const firstColorCode = Array.isArray(graphicColors) && graphicColors.length > 0 ? graphicColors[0] : null;
			if (firstColorCode && !this.isRunningInBrowser && this.controller.getColorByCodeFromLookup) {
				try {
					const lookupResult = await this.controller.getColorByCodeFromLookup(firstColorCode);
					if (lookupResult?.success && lookupResult.color) {
						bodyColorData = {
							bodyColor: lookupResult.color.hex,
							colorName: lookupResult.color.colorName,
							cmyk: lookupResult.color.cmyk,
							rgb: lookupResult.color.rgb
						};
						console.log('[SEPARATIONS] Body color from COLOR_CODE_LOOKUP.xlsx:', bodyColorData.colorName, bodyColorData.bodyColor);
					} else {
						console.warn('[SEPARATIONS] Color lookup failed for code:', firstColorCode, lookupResult?.error);
					}
				} catch (lookupErr) {
					console.warn('[SEPARATIONS] Color lookup error for code:', firstColorCode, lookupErr);
				}
			}

			/*
			 * Brand from the profile name when it names Nike or Fanatics (a profile picked in Add
			 * Separation wins over the style's row), else the Styles.xlsx "Brand" column (first style
			 * that has one) — the host uses it
			 * for the [Brand] file/folder token (first letter: F for Fanatics, N for Nike) and to show
			 * the matching Footer sublayer in the SEP template at Prepare.
			 */
			let brandName = footerBrandFromProfileName(profileName);
			if (!brandName && !this.isRunningInBrowser && styleCodes.length > 0) {
				try {
					const styleInfoResult = await this.controller.getStyleInformation(styleCodes);
					if (styleInfoResult?.success && styleInfoResult.styleInfoMap) {
						for (const code of styleCodes) {
							const info =
								styleInfoResult.styleInfoMap[code] ||
								styleInfoResult.styleInfoMap[String(code).trim()];
							const value = info && (info['Brand'] || info['brand'] || info['BRAND']);
							if (value && String(value).trim() !== '') {
								brandName = String(value).trim();
								break;
							}
						}
					}
				} catch (brandErr) {
					console.warn('[SEPARATIONS] Brand lookup failed:', brandErr);
				}
			}
			if (!brandName) {
				brandName = brandFromProfileName(profileName);
				console.warn(
					'[SEPARATIONS] No Brand value in Styles.xlsx for styles:',
					styleCodes,
					'- using brand from profile name:',
					brandName || '(none)'
				);
			}

			const profileMetadata: any = {
				profileName: profileName,
				profileCode: profileCode,
				brand: brandName,
				styleCodes: styleCodes,
				colorCodes: graphicColors,
				graphicName: graphicName,
				createdDate: new Date().toISOString(),
				artistName: artistName,
				artistInitials: artistInitials,
				position: position,
				distress: graphicDistress,
				profileDistress: graphicDistress ? 'Y' : 'N'
			};
			if (profileInfo && profileInfo.found) {
				if (profileInfo.profileName) {
					profileMetadata.resolvedProfileName = String(profileInfo.profileName);
				}
				if (profileInfo.profileCode) {
					profileMetadata.profileCode = String(profileInfo.profileCode);
				}
				if (profileInfo.distress != null && String(profileInfo.distress).trim() !== '') {
					profileMetadata.profileDistress = String(profileInfo.distress).trim().toUpperCase() === 'Y' ? 'Y' : 'N';
				}
				const toEnabled = (value: any) => {
					if (value === true || value === 1) return true;
					if (typeof value === 'string') {
						const normalized = value.trim().toUpperCase();
						return normalized === 'Y' || normalized === 'YES' || normalized === 'TRUE' || normalized === '1';
					}
					return false;
				};
				profileMetadata.underbaseEnabled = [
					true,
					!!profileInfo.underbase2Enabled,
					!!profileInfo.underbase3Enabled,
					!!profileInfo.underbase4Enabled
				];
				profileMetadata.underbaseMeshes = [
					profileInfo.ub1Mesh != null ? String(profileInfo.ub1Mesh) : '',
					profileInfo.ub2Mesh != null ? String(profileInfo.ub2Mesh) : '',
					profileInfo.ub3Mesh != null ? String(profileInfo.ub3Mesh) : '',
					profileInfo.ub4Mesh != null ? String(profileInfo.ub4Mesh) : ''
				];
				profileMetadata.underbaseKnockoutBlack = Array.isArray(profileInfo.underbaseKnockoutBlack)
					? [
						!!profileInfo.underbaseKnockoutBlack[0],
						!!profileInfo.underbaseKnockoutBlack[1],
						!!profileInfo.underbaseKnockoutBlack[2],
						!!profileInfo.underbaseKnockoutBlack[3]
					]
					: [false, false, false, false];
				const defaultUbSwatches = ['White UB', 'White UB', 'White UB', 'White UB'];
				const srcUbSwatches = (profileInfo as any).underbaseKnockoutSwatches;
				profileMetadata.underbaseKnockoutSwatches = Array.isArray(srcUbSwatches)
					? [0, 1, 2, 3].map((j) =>
						srcUbSwatches[j] != null && String(srcUbSwatches[j]).trim() !== ''
							? String(srcUbSwatches[j]).trim()
							: defaultUbSwatches[j]
					)
					: [...defaultUbSwatches];
				/*
				 * Custom per-UB names live in the raw Profiles.json (the Node profileInfo does not expose
				 * them), so read them directly and thread them through so the JSX underbase generator can
				 * use each custom name for the underbase swatch + layer name.
				 */
				profileMetadata.underbaseNames = await this.resolveUnderbaseNamesForProfile(
					profileMetadata.profileCode,
					profileMetadata.resolvedProfileName || profileName
				);
				profileMetadata.blackInksKnockoutDisplay =
					profileInfo.blackInksKnockoutDisplay != null
						? String(profileInfo.blackInksKnockoutDisplay)
						: '';
				profileMetadata.underbaseSwatch =
					(profileInfo as any).underbaseSwatch != null && String((profileInfo as any).underbaseSwatch).trim() !== ''
						? String((profileInfo as any).underbaseSwatch).trim()
						: ((profileInfo as any)['Underbase Swatch'] != null && String((profileInfo as any)['Underbase Swatch']).trim() !== ''
							? String((profileInfo as any)['Underbase Swatch']).trim()
							: 'White UB');
				profileMetadata.blocker = toEnabled((profileInfo as any).blocker);
				profileMetadata.blockerMesh =
					(profileInfo as any).blockerMesh != null
						? String((profileInfo as any).blockerMesh)
						: (
							(profileInfo as any)['Blocker Mesh'] != null
								? String((profileInfo as any)['Blocker Mesh'])
								: ''
						);
				profileMetadata.formatInkNameLabel = !!(profileInfo as any).formatInkNameLabel;
				profileMetadata.colorNameLabelFormat =
					(profileInfo as any).colorNameLabelFormat != null && String((profileInfo as any).colorNameLabelFormat).trim() !== ''
						? String((profileInfo as any).colorNameLabelFormat)
						: 'PANTONE ### C';
				console.log('[SEPARATIONS][UB_DEBUG] profileMetadata underbase flags/meshes:', {
					profileName,
					profileCode,
					graphicDistress,
					profileDistress: profileMetadata.profileDistress,
					resolvedProfileName: profileMetadata.resolvedProfileName,
					underbaseEnabled: profileMetadata.underbaseEnabled,
					underbaseMeshes: profileMetadata.underbaseMeshes,
					underbaseKnockoutBlack: profileMetadata.underbaseKnockoutBlack,
					underbaseKnockoutSwatches: profileMetadata.underbaseKnockoutSwatches,
					underbaseSwatch: profileMetadata.underbaseSwatch,
					blackInksKnockoutDisplay: profileMetadata.blackInksKnockoutDisplay
				});
			} else {
				console.warn('[SEPARATIONS][UB_DEBUG] No profileInfo found; underbaseEnabled not set on metadata', {
					profileName,
					profileCode
				});
			}
			if (bodyColorData) {
				profileMetadata.bodyColorData = bodyColorData;
			}

			const graphicUnderbaseSwatch =
				graphicData?.underbase234Swatch ||
				graphicData?.underbase2Swatch ||
				'';
			if (graphicUnderbaseSwatch && String(graphicUnderbaseSwatch).trim() !== '') {
				const ubSwatch = String(graphicUnderbaseSwatch).trim();
				profileMetadata.underbase2Swatch = ubSwatch;
				profileMetadata.underbase3Swatch = ubSwatch;
				profileMetadata.underbase4Swatch = ubSwatch;
			}

			if (!this.isRunningInBrowser && this.teamCode && this.controller.getBatchRowVariableSource) {
				const docPath = this.versionDocumentPath || undefined;
				try {
					const batchVar = await this.controller.getBatchRowVariableSource(this.teamCode, docPath);
					if (batchVar?.success && batchVar.fields && Object.keys(batchVar.fields).length > 0) {
						profileMetadata.batchVariableSource = batchVar.fields;
					}
				} catch (batchErr) {
					console.warn('[SEPARATIONS] batchVariableSource from Batch Excel skipped:', batchErr);
				}
			}

			/*
			 * Separation file NAME comes from the Export Settings "Separation file path" pattern. The host
			 * resolves its tokens (from the team JSON batch row + position/profile) and uses its basename;
			 * the folder stays the standard 09 SEPARATIONS/[League]/[Team]/[Graphic]/ structure.
			 */
			if (this.separationFilePathPattern && this.separationFilePathPattern.trim() !== '') {
				profileMetadata.separationFileNamePattern = this.separationFilePathPattern.trim();
			}

			/*
			 * Graphic scale saved through Edit ("Scale graphic to … %"). Stamped into the payload so the
			 * SEP document records it AND so Generate keeps it: Generate rewrites this group's
			 * LEAPSeparationProfileData entry from the SEP document's profileMetadata, which would
			 * otherwise drop the saved value. Applied to the art once Prepare returns (see below).
			 */
			/*
			 * A separate same-profile group stamps its id, so the JSX records THIS group's version, file
			 * and LEAPSeparationProfileData entry instead of the ordinary group's (and refuses to overwrite
			 * another group's file). Generate reads it back from the SEP document.
			 */
			if (separation.groupId) {
				profileMetadata.separationGroupId = separation.groupId;
			}
			if (stage === 'prepare' && !this.isRunningInBrowser) {
				prepareScalePercent = await this.savedScalePercentFor(graphicName, profileName, separation.groupId);
				if (prepareScalePercent != null) {
					profileMetadata.graphicScalePercent = prepareScalePercent;
				}
			}

			preparedProfileInfo = profileInfo;
			preparedProfileMetadata = profileMetadata;
			console.log('[SEPARATIONS][UB_DEBUG] ' + stage + ' payload profileMetadata:', profileMetadata);
			if (stage === 'prepare') {
				return this.controller.prepareForSeps(graphicName, styleCodes, profileMetadata, {
					sepsTemplateFileName,
					prepareFromSelection,
					overwriteSeparationPath
				});
			}
			/* Generate runs on the prepared SEP doc; the host reads profileMetadata back from that
			   document's XMP (stamped at Prepare, possibly edited since), so what we pass is advisory. */
			return this.controller.generateFromPrepared(graphicName, styleCodes, profileMetadata, { sepsTemplateFileName });
			/* LEGACY single-shot (no Prepare step) — intentionally disabled, kept for reference:
			return this.controller.performSeparation(graphicName, styleCodes, profileMetadata, {
				sepsTemplateFileName
			});
			*/
		};

		getProfileCodeAndCreateSeparation()
			.then((result) => {
				console.log('[SEPARATIONS] ' + stage + ' result:', result);
				if (result.success) {
					setTimeout(() => {
						this.loadSeparationPaths();
					}, 1000);

					setTimeout(() => {
						this.loadSeparationPaths();
					}, 2500);

					setTimeout(() => {
						this.loadSeparationPaths();
					}, 4000);

					if (stage === 'prepare') {
						/*
						 * Stay on the Separations tab: the prepared SEP document is now the active document,
						 * so a refresh flips the buttons (Prepare disabled, Generate enabled) and the user can
						 * edit the art before generating.
						 */
						this.dataIssues.clear('separation-generate');
						this.reportCadPlacement(result, graphicName);
						/* An older host ignores overwriteSeparationPath and writes a pattern-named file instead. */
						const norm = (p: any) => String(p || '').replace(/\\/g, '/').toLowerCase();
						if (overwriteSeparationPath && norm(result?.separatedDocumentPath) !== norm(overwriteSeparationPath)) {
							this.reportFailure(
								'separation-reprepare',
								'Re-prepare wrote "' + this.getFileNameFromPath(result?.separatedDocumentPath || '') + '" instead of replacing "' +
								this.getFileNameFromPath(overwriteSeparationPath) + '". Update the LEAP Seps extension.'
							);
						} else {
							this.dataIssues.clear('separation-reprepare');
						}
						/*
						 * Scale first, while the prepared SEP document is still the active one, so the user
						 * edits the art at its final size. Then the table prefill and the refresh, as before.
						 */
						this.applyPreparedScale(graphicName, prepareScalePercent, result?.separatedDocumentPath).finally(() => {
							/* Fill the document's printed PG Ink / GRID INFO BOX from the profile (document-only
							   preview; Generate rewrites it from the real plates). */
							this.prefillSepTableAfterPrepare(preparedProfileInfo, preparedProfileMetadata);
							this.refreshData();
						});
						return;
					}

					const tabNavigation = (window as any).__LEAP_TAB_NAVIGATION__;
					if (tabNavigation && typeof tabNavigation.navigateToTab === 'function') {
						tabNavigation.navigateToTab(2);

						setTimeout(() => {
							if ((window as any).__LEAP_SEPARATION_COLORS_REFRESH__) {
								(window as any).__LEAP_SEPARATION_COLORS_REFRESH__();
							}
						}, 500);
					}
				} else {
					const message =
						result?.error ||
						'Separation failed. See today\'s log in Documents/LEAP Settings/Logs/LEAP_Seps.';
					this.leapSepsLog.logError('Separations', message, result);
					console.error('[SEPARATIONS] performSeparation failed:', result);
					this.reportFailure('separation-generate', message);
				}
			})
			.catch((err) => {
				this.leapSepsLog.logError('Separations', err);
				console.error('[SEPARATIONS] performSeparation error:', err);
				this.reportFailure('separation-generate', err?.message || String(err));
			});
	}

	/*
	 * Open a previously generated separation from its RECORDED absolute path.
	 *
	 * The path is whatever the separation wrote down (XMP entry / sidecar), so it is correct wherever the
	 * file was created. It can still go stale: the user may move, rename or delete the .ai outside the
	 * panel. That used to fail silently — the click did nothing and no message appeared — so a missing
	 * file now says so and offers the fix (re-generate), which is the agreed stale-sidecar behaviour.
	 */
	handleOpenSeparation(filePath: string): void {
		this.controller
			.openSeparationDocument(filePath)
			.then((result) => {
				if (result.success) {
					setTimeout(() => {
						const tabNavigation = (window as any).__LEAP_TAB_NAVIGATION__;
						if (tabNavigation && typeof tabNavigation.navigateToTab === 'function') {
							tabNavigation.navigateToTab(2);

							setTimeout(() => {
								if ((window as any).__LEAP_SEPARATION_COLORS_REFRESH__) {
									(window as any).__LEAP_SEPARATION_COLORS_REFRESH__();
								}
							}, 500);
						}
					}, 500);
					return;
				}
				const message =
					'Separation file not found:\n' +
					(filePath || '(no path recorded)') +
					'\n\nIt may have been moved, renamed or deleted. Generate the separation again to recreate it.';
				this.leapSepsLog.logError('Separations', message, result);
				console.error('[SEPARATIONS] openSeparationDocument failed:', result);
				this.reportFailure('separation-open', message.replace(/\n+/g, ' '));
			})
			.catch((err) => {
				this.leapSepsLog.logError('Separations', err);
				console.error('[SEPARATIONS] openSeparationDocument error:', err);
				this.reportFailure('separation-open', err?.message || String(err));
			});
	}

	/* Profiles the user deleted for THIS document (XMP LEAPSuppressedSeparationProfiles). */
	suppressedProfiles: string[] = [];

	private isProfileSuppressed(profileName: string): boolean {
		const target = String(profileName || '').trim().toUpperCase();
		return this.suppressedProfiles.some((p) => String(p || '').trim().toUpperCase() === target);
	}

	/* Applied wherever the list is (re)built, so a deleted profile stays gone across reloads. */
	private filterSuppressedGroups(list: Separation[]): Separation[] {
		if (!this.suppressedProfiles.length) return list;
		const kept = list.filter((sep) => !this.isProfileSuppressed(sep.profile));
		if (kept.length !== list.length) {
			console.log('[Separations] Suppressed profiles hidden:', list.length - kept.length);
		}
		return kept;
	}

	/* Did this row come from a manual Add Separation (XMP), rather than Styles.xlsx grouping? */
	isXmpSeparationGroup(separation: Separation): boolean {
		const profile = String(separation?.profile || '').trim().toUpperCase();
		return this.xmpSeparationGroups.some((g) => String(g.profile || '').trim().toUpperCase() === profile);
	}

	/*
	 * Row menu: Delete on EVERY group. Manually added (XMP) groups get their entries removed;
	 * Excel-derived groups are SUPPRESSED per document (they regenerate from the team style codes
	 * otherwise). A group WITH a generated file also deletes that file — hot-market case: the garment
	 * code dictates e.g. HSWB by default but the job prints plastisol, so the user adds the right
	 * profile manually and deletes the default one even after it was generated.
	 */
	/* Menu of a LEAP row WITHOUT a separation file. Duplicate needs a file, so it is not offered here. */
	getSeparationMenuItems(separation: Separation, graphicName: string): string[] {
		return ['Edit', SeparationsComponent.DELETE_PROFILE_ITEM];
	}

	/*
	 * "Duplicate" = copy the SEP file for another style (2026-10-19, Charu). The OLD Duplicate (move styles
	 * to another profile, openSeparationActionDialog('duplicate')) is no longer in any menu; its code is
	 * kept and still runs for OLD_DUPLICATE_ITEM, so it can be put back by adding that item to a menu.
	 */
	static readonly DUPLICATE_FILE_ITEM = 'Duplicate';
	static readonly OLD_DUPLICATE_ITEM = 'Duplicate (move styles)';
	/* Delete Separation File = only the file (the row stays); Delete Profile = the row (and its file, if any). */
	static readonly DELETE_FILE_ITEM = 'Delete Separation File';
	static readonly DELETE_PROFILE_ITEM = 'Delete Profile';

	/* Menu of a LEAP row that HAS a separation file: Duplicate only while the file is on disk. */
	getSeparationFileMenuItems(separation: Separation, graphicName: string): string[] {
		const items = [SeparationsComponent.DELETE_FILE_ITEM, SeparationsComponent.DELETE_PROFILE_ITEM, 'Edit'];
		if (this.sepFileExists(this.getSeparationPath(separation, graphicName))) {
			items.push(SeparationsComponent.DUPLICATE_FILE_ITEM);
		}
		return items;
	}

	/* Standalone / NN Pro row menu, same rules as LEAP: Delete Separation File / Delete Profile / Duplicate (file on disk). */
	getStandaloneJobMenuItems(job: any): string[] {
		if (!job?.separatedDocumentPath) {
			return [SeparationsComponent.DELETE_PROFILE_ITEM];
		}
		const items = [SeparationsComponent.DELETE_FILE_ITEM, SeparationsComponent.DELETE_PROFILE_ITEM];
		if (this.sepFileExists(job.separatedDocumentPath)) {
			items.push(SeparationsComponent.DUPLICATE_FILE_ITEM);
		}
		return items;
	}

	/* Panel-side existence check (cep_node fs); false in a browser or on any error. */
	sepFileExists(path: string | null | undefined): boolean {
		const p = String(path || '').trim();
		if (!p) return false;
		try {
			const req = (window as any).cep_node?.require;
			return !!req && req('fs').existsSync(p);
		} catch {
			return false;
		}
	}

	/* ---- Duplicate (the SEP file, for another style) ---- */

	duplicateFileDialogOpen = false;
	duplicateFileExistingName = '';
	duplicateFileExistingStyles: string[] = [];
	duplicateFileProfileName = '';
	duplicateFileExistingPosition = '';
	duplicateFilePositionOptions: string[] = [];
	isDuplicatingFile = false;
	private duplicateFileContext:
		| { kind: 'leap'; sourcePath: string; graphicName: string; profileName: string; groupId?: string }
		| { kind: 'standalone'; sourcePath: string; job: any }
		| null = null;

	private openDuplicateFileDialog(
		context: { kind: 'leap'; sourcePath: string; graphicName: string; profileName: string; groupId?: string } | { kind: 'standalone'; sourcePath: string; job: any },
		profileName: string,
		styleCodes: string[],
		position = ''
	): void {
		if (this.isDuplicatingFile) return;
		if (!this.sepFileExists(context.sourcePath)) {
			this.reportFailure('separation-duplicate-file', 'The separation file was not found on disk: ' + context.sourcePath);
			return;
		}
		this.duplicateFileContext = context;
		this.duplicateFileExistingName = this.getFileNameFromPath(context.sourcePath);
		this.duplicateFileExistingStyles = styleCodes.map((c) => String(c || '').trim()).filter(Boolean);
		this.duplicateFileProfileName = profileName;
		this.duplicateFileExistingPosition = String(position || '').trim();
		this.duplicateFileDialogOpen = true;
		/* Positions arrive a moment later; the dialog lists them as soon as they do. */
		this.controller.getDuplicatePositionOptions().then((list) => {
			this.duplicateFilePositionOptions = list;
			this.cdr.detectChanges();
		});
		this.cdr.detectChanges();
	}

	cancelDuplicateFileDialog(): void {
		this.duplicateFileDialogOpen = false;
		this.duplicateFileContext = null;
		this.cdr.detectChanges();
	}

	async confirmDuplicateFileDialog(result: SeparationProfileActionDialogResult): Promise<void> {
		const ctx = this.duplicateFileContext;
		this.duplicateFileDialogOpen = false;
		this.duplicateFileContext = null;
		if (!ctx || this.isDuplicatingFile || this.isRunningInBrowser) {
			this.cdr.detectChanges();
			return;
		}
		const newStyle = String(result.styleNumber || '').trim();
		const newPosition = String(result.position || '').trim();
		const fileName = String(result.fileName || '').trim();
		if ((!newStyle && !newPosition) || !fileName) {
			return;
		}
		const label = [newStyle, newPosition].filter(Boolean).join(' / ');
		this.isDuplicatingFile = true;
		this.cdr.detectChanges();
		this.leapSepsLog.logClick('Duplicate separation file for ' + label, { fileName, newStyle, newPosition, scalePercent: result.scalePercent });
		try {
			const res = await this.controller.duplicateSeparationFileForStyle({
				sourcePath: ctx.sourcePath,
				fileName,
				newStyle,
				newPosition,
				scalePercent: result.scalePercent,
				target: ctx.kind === 'leap'
					? { kind: 'leap', graphicName: ctx.graphicName, profileName: ctx.profileName, groupId: ctx.groupId }
					: { kind: 'standalone', job: ctx.job }
			});
			if (!res?.success) {
				this.reportFailure('separation-duplicate-file', 'Could not duplicate the separation file: ' + (res?.error || 'Unknown error'));
				return;
			}
			this.dataIssues.clear('separation-duplicate-file');
			this.leapSepsLog.logInfo(
				'Separations',
				'Duplicated separation file for ' + label + ': ' + res.separatedDocumentPath +
				(res.scaled ? ' (resized ' + res.scaled.layer + ' to ' + result.scalePercent + '%)' : '')
			);
			this.controller.reportDuplicateCadMiss(res, label);
			if (ctx.kind === 'leap') {
				await this.loadSeparationPaths();
			} else {
				await this.loadStandaloneJobs();
			}
		} catch (err: any) {
			this.reportFailure('separation-duplicate-file', 'Could not duplicate the separation file: ' + (err?.message || err));
		} finally {
			this.isDuplicatingFile = false;
			this.cdr.detectChanges();
		}
	}

	/* A LEAP row's position: the one it was prepared with, else its graphic's (Organize Graphics). */
	private positionForSeparation(separation: any, graphicName: string): string {
		const fromMeta = String(separation?.profileMetadata?.position || separation?.position || '').trim();
		if (fromMeta) return fromMeta;
		const graphic = this.graphicsData.find((g: any) => g && g.name === graphicName);
		return String((graphic && graphic.position) || '').trim();
	}

	/* ---- Standalone / NN Pro row menu ---- */

	standaloneDeleteTarget: any = null;

	get standaloneDeleteMessage(): string {
		const job = this.standaloneDeleteTarget;
		if (!job) return '';
		return this.buildDeleteProfileMessage(String(job.profileName || ''), String(job.styleCode || ''), String(job.separatedDocumentPath || ''));
	}

	handleStandaloneJobMenuClick(item: string, job: any): void {
		this.leapSepsLog.logClick('Standalone separation menu: ' + item, { position: job?.position, profile: job?.profileName });
		if (!job || this.isRunningInBrowser) return;
		if (item === SeparationsComponent.DELETE_PROFILE_ITEM) {
			this.standaloneDeleteTarget = job;
			this.cdr.detectChanges();
			return;
		}
		if (item === SeparationsComponent.DELETE_FILE_ITEM) {
			this.standaloneDeleteFileTarget = job;
			this.cdr.detectChanges();
			return;
		}
		if (item === SeparationsComponent.DUPLICATE_FILE_ITEM) {
			this.openDuplicateFileDialog(
				{ kind: 'standalone', sourcePath: String(job.separatedDocumentPath || ''), job },
				String(job.profileName || ''),
				this.parseStandaloneJobStyleCodes(job),
				String(job.position || '')
			);
		}
	}

	standaloneDeleteFileTarget: any = null;

	get standaloneDeleteFileMessage(): string {
		const job = this.standaloneDeleteFileTarget;
		return job ? this.buildDeleteFileMessage(String(job.separatedDocumentPath || '')) : '';
	}

	cancelStandaloneDeleteFile(): void {
		this.standaloneDeleteFileTarget = null;
		this.cdr.detectChanges();
	}

	/* Delete only the SEP file, then clear the row's link. A file that cannot be deleted keeps the link. */
	async confirmStandaloneDeleteFile(): Promise<void> {
		const job = this.standaloneDeleteFileTarget;
		this.standaloneDeleteFileTarget = null;
		if (!job) return;
		try {
			const path = String(job.separatedDocumentPath || '');
			if (this.sepFileExists(path)) {
				const fileRes: any = await this.controller.deleteSeparationFileFromDisk(path);
				if (!fileRes?.success) {
					this.reportFailure('separation-delete', 'Could not delete the separation file: ' + (fileRes?.error || 'Unknown error'));
					return;
				}
			}
			/* '' = the active document (the one whose rows are listed). */
			const res: any = await this.controller.recordStandaloneJobSepPath('', job, '');
			if (!res?.success || !res.recorded) {
				this.reportFailure('separation-delete', 'The file was deleted but the row still links it: ' + (res?.error || 'row not found'));
			} else {
				this.leapSepsLog.logInfo('Separations', 'Deleted separation file ' + path);
			}
			await this.loadStandaloneJobs();
		} catch (err: any) {
			this.reportFailure('separation-delete', 'Could not delete the separation file: ' + (err?.message || err));
		} finally {
			this.cdr.detectChanges();
		}
	}

	cancelStandaloneDelete(): void {
		this.standaloneDeleteTarget = null;
		this.cdr.detectChanges();
	}

	/* Delete the row's SEP file first (if any), then the row; a file that cannot be deleted stops both. */
	async confirmStandaloneDelete(): Promise<void> {
		const job = this.standaloneDeleteTarget;
		this.standaloneDeleteTarget = null;
		if (!job) return;
		try {
			const path = String(job.separatedDocumentPath || '');
			if (this.sepFileExists(path)) {
				const fileRes: any = await this.controller.deleteSeparationFileFromDisk(path);
				if (!fileRes?.success) {
					this.reportFailure('separation-delete', 'Could not delete the separation file: ' + (fileRes?.error || 'Unknown error'));
					return;
				}
			}
			const res: any = await this.controller.deleteStandaloneJob(job);
			if (!res?.success) {
				this.reportFailure('separation-delete', 'Could not delete the separation: ' + (res?.error || 'Unknown error'));
				return;
			}
			this.leapSepsLog.logInfo('Separations', 'Deleted standalone separation ' + (job.profileName || '') + ' ' + (job.styleCode || ''));
			await this.loadStandaloneJobs();
		} catch (err: any) {
			this.reportFailure('separation-delete', 'Could not delete the separation: ' + (err?.message || err));
		} finally {
			this.cdr.detectChanges();
		}
	}

	/* Delete confirmation state (mirrors the other confirm dialogs). filePath set = also delete the file. */
	separationDeleteTarget: {
		separationId: number;
		graphicName: string;
		profileName: string;
		filePath: string;
		/* Separate same-profile group id; undefined = an ordinary group. */
		groupId?: string;
	} | null = null;

	/*
	 * ONE wording for LEAP and standalone rows (2026-10-19, Charu).
	 * Delete Profile removes the row from this document; to get it back, use Add Separation.
	 */
	private buildDeleteProfileMessage(profileName: string, styles: string, filePath: string): string {
		const base = 'Delete the profile \u201C' + (profileName || '\u2014') + '\u201D' + (styles ? ' (' + styles + ')' : '') +
			' from this document? To add it again, use Add Separation.';
		if (!filePath || !this.sepFileExists(filePath)) return base;
		return base + ' The separation file \u201C' + this.getFileNameFromPath(filePath) + '\u201D will also be deleted from disk.';
	}

	/* Delete Separation File only deletes the file; the wording does not mention the row. */
	private buildDeleteFileMessage(filePath: string): string {
		return 'Delete the separation file \u201C' + this.getFileNameFromPath(filePath) + '\u201D from disk?';
	}

	get separationDeleteMessage(): string {
		const t = this.separationDeleteTarget;
		if (!t) return '';
		const separation = this.findSeparationById(t.separationId);
		const styles = separation ? this.stylesFor(separation, t.graphicName).join(', ') : '';
		return this.buildDeleteProfileMessage(t.profileName, styles, t.filePath);
	}

	get deleteSeparationFileMessage(): string {
		const ctx = this.deleteSeparationFileContext;
		return ctx ? this.buildDeleteFileMessage(ctx.filePath) : '';
	}

	confirmDeleteSeparationGroup(): void {
		const target = this.separationDeleteTarget;
		this.separationDeleteTarget = null;
		if (!target) return;
		if (target.groupId) {
			this.deleteSeparateGroup(target);
			return;
		}
		/*
		 * Delete = remove any manual XMP entries for the profile AND suppress the profile for this
		 * document. Suppression is what makes deletion stick for Excel-derived groups (0 XMP entries
		 * is a NORMAL outcome for those, not a failure); the entry removal keeps the XMP tidy for
		 * manually added ones.
		 */
		const deleteFileFirst: Promise<string> = target.filePath
			? this.controller.deleteSeparationFileFromDisk(target.filePath).then((r: any) => (r?.success ? '' : (r?.error || 'Unknown error')))
			: Promise.resolve('');
		deleteFileFirst
			.then((fileError: string) => {
				if (fileError) {
					/* File deletion failing must stop the whole delete — suppressing the row while the
					   file survives on disk would hide a real separation. */
					this.reportFailure('separation-delete', 'Could not delete the separation file: ' + fileError);
					throw new Error('__handled__');
				}
			})
			.then(() => this.controller
				.removeSeparationProfileDataEntry({ graphicName: target.graphicName, profileName: target.profileName })
				.catch(() => ({ removed: 0 })))
			.then((res: any) =>
				this.controller
					.setSeparationProfileSuppressed(target.profileName, true)
					.then((sup: any) => ({ removed: res?.removed || 0, sup }))
			)
			.then(({ removed, sup }: any) => {
				if (sup?.success) {
					this.leapSepsLog.logInfo(
						'Separations',
						'Deleted separation group ' + target.profileName +
						' (suppressed for this document; ' + removed + ' XMP entr' + (removed === 1 ? 'y' : 'ies') + ' removed)'
					);
					this.suppressedProfiles.push(target.profileName);
					this.separations = this.filterSuppressedGroups(this.separations);
					this.cdr.detectChanges();
					this.loadSeparationPaths();
				} else {
					this.reportFailure('separation-delete', 'Could not delete the separation: ' + (sup?.error || 'Unknown error'));
				}
			})
			.catch((err: any) => {
				if (err?.message !== '__handled__') {
					this.reportFailure('separation-delete', 'Could not delete the separation: ' + (err?.message || err));
				}
			});
	}

	/*
	 * Delete ONE separate same-profile group: its file, then its own entry. No suppression — that is a
	 * document-wide switch for an ordinary profile group, and using it here would also hide the ordinary
	 * group of the same profile on every graphic.
	 */
	private deleteSeparateGroup(target: { graphicName: string; profileName: string; filePath: string; groupId?: string }): void {
		const groupId = String(target.groupId || '');
		const deleteFileFirst: Promise<string> = target.filePath
			? this.controller.deleteSeparationFileFromDisk(target.filePath).then((r: any) => (r?.success ? '' : (r?.error || 'Unknown error')))
			: Promise.resolve('');
		deleteFileFirst
			.then((fileError: string) => {
				if (fileError) {
					this.reportFailure('separation-delete', 'Could not delete the separation file: ' + fileError);
					throw new Error('__handled__');
				}
				return this.controller.removeSeparationProfileDataEntry({
					graphicName: target.graphicName,
					profileName: target.profileName,
					groupId
				});
			})
			.then((res: any) => {
				if (!res?.success) {
					this.reportFailure('separation-delete', 'Could not delete the separation: ' + (res?.error || 'Unknown error'));
					return;
				}
				this.leapSepsLog.logInfo(
					'Separations',
					'Deleted separate group ' + target.profileName + ' on ' + target.graphicName + ' (' + (res.removed || 0) + ' entry removed)'
				);
				this.separateGroups = this.separateGroups.filter((sep) => sep.groupId !== groupId);
				this.cdr.detectChanges();
				this.loadSeparationPaths();
			})
			.catch((err: any) => {
				if (err?.message !== '__handled__') {
					this.reportFailure('separation-delete', 'Could not delete the separation: ' + (err?.message || err));
				}
			});
	}

	cancelDeleteSeparationGroup(): void {
		this.separationDeleteTarget = null;
		this.cdr.detectChanges();
	}

	handleSeparationMenuClick(item: string, separationId: number, graphicName: string): void {
		this.leapSepsLog.logClick('Separation menu: ' + item, { separationId, graphicName });
		if (item === SeparationsComponent.DELETE_PROFILE_ITEM || item === 'Delete') {
			const separation = this.findSeparationById(separationId);
			if (separation) {
				this.separationDeleteTarget = {
					separationId,
					graphicName,
					profileName: separation.profile,
					filePath: this.getSeparationPath(separation, graphicName) || '',
					groupId: separation.groupId
				};
				this.cdr.detectChanges();
			}
			return;
		}
		if (this.isRunningInBrowser) {
			return;
		}
		const separation = this.findSeparationById(separationId);
		if (!separation) {
			return;
		}

		if (item === SeparationsComponent.DELETE_FILE_ITEM) {
			const filePath = this.getSeparationPath(separation, graphicName);
			if (!filePath) {
				return;
			}
			this.deleteSeparationFileContext = {
				graphicName,
				separationId,
				profileName: separation.profile,
				filePath,
				groupId: separation.groupId
			};
			this.showDeleteSeparationFileConfirm = true;
			this.cdr.detectChanges();
			return;
		}

		if (item === SeparationsComponent.OLD_DUPLICATE_ITEM) {
			this.openSeparationActionDialog('duplicate', graphicName, separation, false);
			return;
		}

		if (item === SeparationsComponent.DUPLICATE_FILE_ITEM) {
			this.openDuplicateFileDialog(
				{
					kind: 'leap',
					sourcePath: this.getSeparationPath(separation, graphicName) || '',
					graphicName,
					profileName: separation.profile,
					groupId: separation.groupId
				},
				separation.profile,
				this.stylesFor(separation, graphicName),
				this.positionForSeparation(separation, graphicName)
			);
			return;
		}

		if (item === 'Edit') {
			this.openSeparationActionDialog('edit-new', graphicName, separation, false);
		}
	}

	/*
	 * Styles a manual profile-add is FOR.
	 *
	 * Standalone: the job row's own styleCode (comma/semicolon list). That is a different field from
	 * LEAP `this.separations[].styles`, so reading only the LEAP list left Profile-mode submit disabled
	 * even when the row clearly showed Styles: NKAC.
	 *
	 * LEAP: the codes currently showing "Unknown Profile" on this graphic. Falls back to the graphic's
	 * full style set when nothing is missing (adding a second profile on purpose) — never the whole
	 * Styles.xlsx catalog.
	 */
	/* Profiles already listed under the graphic the Add dialog is for — where "existing or separate?" applies. */
	get addSeparationExistingProfiles(): string[] {
		const graphic = this.addSeparationDialogGraphicName || '';
		return Array.from(new Set(this.separationsFor(graphic).map((sep) => String(sep.profile || '').trim()).filter(Boolean)));
	}

	get addSeparationTargetStyleCodes(): string[] {
		if (this.addSeparationStandaloneJob) {
			return this.parseStandaloneJobStyleCodes(this.addSeparationStandaloneJob);
		}
		const missing = new Set<string>();
		const all = new Set<string>();
		const graphic = this.addSeparationDialogGraphicName || '';
		for (const sep of this.separations) {
			/* This graphic's styles — the dialog is opened for one graphic, so its target styles are too. */
			for (const sc of this.stylesFor(sep, graphic)) {
				const code = String(sc || '').trim();
				if (!code) continue;
				all.add(code);
				if (this.hasUnknownProfile(sep) || this.isProfileMissingInSettings(sep)) {
					missing.add(code);
				}
			}
		}
		return Array.from(missing.size > 0 ? missing : all);
	}

	private parseStandaloneJobStyleCodes(job: any): string[] {
		const raw = job && job.styleCode != null ? String(job.styleCode) : '';
		return Array.from(
			new Set(
				raw
					.split(/[,;]+/)
					.map((code) => code.trim())
					.filter(Boolean)
			)
		);
	}

	async handleAddSeparation(graphicName: string): Promise<void> {
		if (!graphicName) {
			return;
		}
		await this.ensureStyleCatalogOptionsLoaded();
		/* Offer "Create a separate group" only when the INSTALLED JSX can store it (LEAP documents only). */
		this.separateGroupsSupported =
			!this.isRunningInBrowser && !this.addSeparationStandaloneJob && !this.isNNProDoc
				? await this.controller.separationGroupsSupported()
				: false;
		this.addSeparationDialogGraphicName = graphicName;
		this.addSeparationDialogOpen = true;
		console.log('[Separations] Opening Add Separation dialog', {
			styleCatalogOptionsCount: this.styleCatalogOptions.length,
			teamCode: this.teamCode,
			versionDocumentPath: this.versionDocumentPath || '(none)'
		});
		this.cdr.detectChanges();
	}

	/*
	 * Create a separate same-profile group on the Add dialog's graphic: a NEW entry (never merged into
	 * the ordinary group) carrying its own profileMetadata.separationGroupId, shown only under that
	 * graphic. Prepare then writes its own SEP file — named from the pattern, normally via this group's
	 * own [Style_code] — and the JSX refuses to overwrite another group's file if the names collide.
	 */
	private async addSeparateGroup(profileName: string, styleCodes: string[]): Promise<void> {
		const graphicName = this.addSeparationDialogGraphicName;
		const groupId = 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
		this.isLoadingAddSeparationDialog = true;
		this.cdr.detectChanges();
		try {
			let profileCode: string | null = null;
			try {
				const codeRes = await this.controller.getProfileCodeFromName(profileName);
				if (codeRes?.success && codeRes.profileCode) {
					profileCode = String(codeRes.profileCode);
				}
			} catch (_) {
				profileCode = null;
			}
			const saved = await this.controller.addSeparationProfileDataEntry({
				graphicName,
				profileName,
				styleCodes,
				profileCode,
				separationGroupId: groupId
			});
			/* An older JSX ignores the id and would have MERGED — it reports created:false or no id back. */
			if (!saved?.success || saved?.separationGroupId !== groupId) {
				const message = saved?.success
					? 'The installed LEAP scripts are too old to store a separate group — update them and try again.'
					: String(saved?.error || 'Unknown error');
				this.leapSepsLog.logError('Separations', 'Separate group not created: ' + message, saved);
				this.reportFailure('separation-add', 'Could not create the separate group: ' + message);
				return;
			}
			this.separateGroups = [
				...this.separateGroups,
				{
					id: 100000 + this.separateGroups.length + Date.now() % 100000,
					profile: profileName,
					styles: [...styleCodes],
					colors: [],
					sepFileName: '',
					isCreated: false,
					groupId,
					graphicScope: graphicName
				}
			];
			roiLogEvent({ action: 'sepcreate', doc: graphicName || '', elements: { StyleCodes: styleCodes.length } });
			this.leapSepsLog.logInfo(
				'Separations',
				'Created separate group ' + profileName + ' [' + styleCodes.join(', ') + '] on ' + graphicName + ' (' + groupId + ')'
			);
			await this.loadSeparationPaths(true);
		} catch (err: any) {
			const message = err?.message || String(err);
			this.leapSepsLog.logError('Separations', 'Separate group error: ' + message, err);
			this.reportFailure('separation-add', 'Could not create the separate group: ' + message);
		} finally {
			this.isLoadingAddSeparationDialog = false;
			this.cancelAddSeparationDialog();
		}
	}

	/*
	 * Write one new standalone job per chosen style code: a clone of the source job carrying the new
	 * profile/style, keyed on exportedFilePath + profileName so it ADDS rather than replaces. The
	 * exported .ai is shared — only the separation settings differ.
	 */
	private async addStandaloneSeparationEntries(
		sourceJob: any,
		profileName: string,
		styleCodes: string[]
	): Promise<void> {
		if (this.isRunningInBrowser || typeof this.controller.writeStandaloneJobToXmp !== 'function') {
			console.warn('[Separations] Cannot add standalone separation - controller method unavailable');
			return;
		}
		this.isLoadingAddSeparationDialog = true;
		this.cdr.detectChanges();
		try {
			/*
			 * ONE job for the profile, carrying ALL its style codes — mirroring the LEAP list, where a profile
			 * is a single row listing every style that resolved to it.
			 *
			 * Writing one job PER style code was wrong: they all share the upsert key
			 * (exportedFilePath + profileName), so each overwrote the previous one and 16 codes produced a
			 * single surviving entry.
			 */
			const job = {
				...sourceJob,
				profileName: profileName,
				styleCode: styleCodes.join(', ')
			};
			delete job.autoGenerate;
			const docPath = job.sourceDocumentPath || '';
			console.log('[Separations] Adding standalone separation', {
				profileName,
				styleCodes,
				exportedFilePath: job.exportedFilePath,
				sourceDocumentPath: docPath || '(active document)'
			});
			const res: any = await this.controller.writeStandaloneJobToXmp(job, docPath);
			console.log('[Separations] writeStandaloneJobToXmp response', res);
			if (!res || !res.success) {
				const msg = (res && res.error) || 'Unknown error';
				console.error('[Separations] Could not add standalone separation:', msg);
				this.leapSepsLog.logError('Separations', 'Add separation failed: ' + msg);
				this.reportFailure('separation-add', 'Could not add the separation: ' + msg);
				return;
			}
			/* Re-read so the list reflects exactly what is now recorded on the document. */
			await this.loadStandaloneJobs();
			console.log('[Separations] Standalone jobs after add:', this.standaloneJobs.length);
		} catch (err: any) {
			console.error('[Separations] Add standalone separation failed:', err);
			this.leapSepsLog.logError('Separations', err);
			this.reportFailure('separation-add', 'Could not add the separation: ' + ((err && err.message) || String(err)));
		} finally {
			this.isLoadingAddSeparationDialog = false;
			this.cdr.detectChanges();
		}
	}

	cancelAddSeparationDialog(): void {
		this.addSeparationDialogOpen = false;
		this.addSeparationDialogGraphicName = '';
		this.addSeparationStandaloneJob = null;
		this.cdr.detectChanges();
	}

	// ----- TEAMOUT-WIDE MANUAL STYLE->PROFILE DECISIONS — PARKED (2026-08-25) -----
	// Fully built (compiles clean); disabled on user decision until scheduled.
	// Re-enable: uncomment this block, the two call sites marked "TEAMOUT-SCOPE PERSISTENCE — parked",
	// and the scope radios in add-separation-dialog.component.html. Design: docs/TODO.md "Teamout profile overrides".
	// 	/* ----- Teamout-wide manual style->profile decisions ----- */

	// 	/*
	// 	 * Overrides live in ONE json at the job root (the folder that contains 01 TEAMOUTS), keyed by
	// 	 * style code — so a decision made once ("991N is Fanatics-Plastisol") applies to every file of
	// 	 * the teamout, exactly like the user asked. Read best-effort on every separations load and merged
	// 	 * over the Styles.xlsx map (an explicit user decision wins over the sheet).
	// 	 */
	// 	private teamoutOverridesPath(): string {
	// 		try {
	// 			const req = (window as any).cep_node?.require;
	// 			if (!req || !this.versionDocumentPath) return '';
	// 			const fs = req('fs');
	// 			const path = req('path');
	// 			let dir = path.dirname(String(this.versionDocumentPath));
	// 			for (let up = 0; up < 12; up++) {
	// 				if (fs.existsSync(path.join(dir, '01 TEAMOUTS'))) {
	// 					return path.join(dir, 'style_profile_overrides.json');
	// 				}
	// 				const parent = path.dirname(dir);
	// 				if (!parent || parent === dir) break;
	// 				dir = parent;
	// 			}
	// 		} catch (e) { /* best-effort */ }
	// 		return '';
	// 	}

	// 	private readTeamoutProfileOverrides(): { [styleCode: string]: string } {
	// 		try {
	// 			const req = (window as any).cep_node?.require;
	// 			const file = this.teamoutOverridesPath();
	// 			if (!req || !file) return {};
	// 			const fs = req('fs');
	// 			if (!fs.existsSync(file)) return {};
	// 			const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
	// 			return parsed && typeof parsed === 'object' ? parsed : {};
	// 		} catch (e) {
	// 			return {};
	// 		}
	// 	}

	// 	private writeTeamoutProfileOverrides(styleCodes: string[], profileName: string): void {
	// 		try {
	// 			const req = (window as any).cep_node?.require;
	// 			const file = this.teamoutOverridesPath();
	// 			if (!req || !file) {
	// 				this.leapSepsLog.logWarn('Separations', 'Teamout override not saved - job root not found from ' + (this.versionDocumentPath || '(no doc)'));
	// 				return;
	// 			}
	// 			const fs = req('fs');
	// 			const current = this.readTeamoutProfileOverrides();
	// 			styleCodes.forEach((sc) => { current[String(sc).trim()] = profileName; });
	// 			fs.writeFileSync(file, JSON.stringify(current, null, 2), 'utf8');
	// 			this.leapSepsLog.logInfo('Separations', 'Teamout profile override saved: ' + styleCodes.join(', ') + ' -> ' + profileName + ' (' + file + ')');
	// 		} catch (e: any) {
	// 			this.leapSepsLog.logError('Separations', 'Teamout override write failed: ' + (e?.message || e));
	// 		}
	// 	}

	// 	/* Merge decisions over the Styles.xlsx map — normalized on style code, override wins. */
	// 	private applyTeamoutOverrides(profileMap: { [k: string]: string }, styleCodes: string[]): void {
	// 		const overrides = this.readTeamoutProfileOverrides();
	// 		const norm = (v: string) => String(v || '').toUpperCase().replace(/[\s\u00A0]+/g, '');
	// 		const byNorm: { [k: string]: string } = {};
	// 		Object.keys(overrides).forEach((k) => { byNorm[norm(k)] = overrides[k]; });
	// 		let applied = 0;
	// 		styleCodes.forEach((sc) => {
	// 			const hit = byNorm[norm(sc)];
	// 			if (hit) { profileMap[sc] = hit; applied++; }
	// 		});
	// 		if (applied > 0) {
	// 			console.log('[Separations] Applied teamout profile overrides for', applied, 'style code(s)');
	// 		}
	// 	}


	async confirmAddSeparationDialog(result: AddSeparationDialogResult): Promise<void> {
		console.log('[Separations] confirmAddSeparationDialog invoked', {
			graphicName: this.addSeparationDialogGraphicName,
			result
		});
		const profileName = String(result?.profileName || '').trim();
		const styleCodes = Array.isArray(result?.styleCodes)
			? result.styleCodes.map((s) => String(s || '').trim()).filter(Boolean)
			: [];
		if (!profileName || styleCodes.length === 0) {
			console.warn('[Separations] confirmAddSeparationDialog aborted - invalid payload', {
				profileName,
				styleCodes
			});
			this.cancelAddSeparationDialog();
			return;
		}

		/*
		 * SEPARATE same-profile group (2026-10-02). Handled before everything below on purpose: it must
		 * not un-suppress the ordinary group of this profile, nor merge into it (upsertMany).
		 */
		if (
			result?.groupMode === 'separate' &&
			this.separateGroupsSupported &&
			!this.addSeparationStandaloneJob &&
			!this.isRunningInBrowser
		) {
			await this.addSeparateGroup(profileName, styleCodes);
			return;
		}

		/* TEAMOUT-SCOPE PERSISTENCE — parked (2026-08-25), see docs/TODO.md "Teamout profile overrides".
		if (result?.scope === 'teamout') {
			this.writeTeamoutProfileOverrides(styleCodes, profileName);
		}
		*/

		/* Adding a profile back clears its per-document suppression — otherwise the new group would be
		   filtered out on the very next load and the add would look like it did nothing. */
		if (this.isProfileSuppressed(profileName)) {
			this.suppressedProfiles = this.suppressedProfiles.filter(
				(prof) => String(prof || '').trim().toUpperCase() !== profileName.trim().toUpperCase()
			);
			this.controller.setSeparationProfileSuppressed(profileName, false).catch(() => { /* best-effort */ });
		}

		/* Standalone: persist as another LEAPStandaloneJobs entry, not a LEAP XMP row. */
		if (this.addSeparationStandaloneJob) {
			await this.addStandaloneSeparationEntries(this.addSeparationStandaloneJob, profileName, styleCodes);
			this.cancelAddSeparationDialog();
			return;
		}

		const upsertMany = (codes: string[]) => {
			let next = [...this.separations];
			codes.forEach((styleCode) => {
				next = this.upsertSeparationGroupInList(next, profileName, styleCode);
			});
			this.separations = next;
		};

		if (this.isRunningInBrowser) {
			console.log('[Separations] Browser mode add separation - applying UI only', {
				profileName,
				styleCodes
			});
			upsertMany(styleCodes);
			this.cancelAddSeparationDialog();
			return;
		}

		if (!this.controller.addSeparationProfileDataEntry) {
			console.warn('[Separations] addSeparationProfileDataEntry is not available');
			this.cancelAddSeparationDialog();
			return;
		}

		this.isLoadingAddSeparationDialog = true;
		this.cdr.detectChanges();
		try {
			let profileCode: string | null = null;
			try {
				const codeRes = await this.controller.getProfileCodeFromName(profileName);
				if (codeRes?.success && codeRes.profileCode) {
					profileCode = String(codeRes.profileCode);
				}
			} catch (_) {
				profileCode = null;
			}

			const saveResult = await this.controller.addSeparationProfileDataEntry({
				graphicName: this.addSeparationDialogGraphicName,
				profileName,
				styleCodes,
				profileCode
			});
			console.log('[Separations] addSeparationProfileDataEntry response', saveResult);
			if (saveResult?.success) {
				upsertMany(styleCodes);
				// ROI: one sepcreate event per separation created (see services/roi.ts; never throws)
				roiLogEvent({
					action: 'sepcreate',
					doc: this.addSeparationDialogGraphicName || '',
					elements: { StyleCodes: styleCodes.length }
				});
				// Refresh XMP-derived groups to ensure reopen consistency.
				await this.loadSeparationPaths(true);
				console.log('[Separations] Add separation completed successfully', {
					profileName,
					styleCodes
				});
			} else {
				console.warn('[Separations] Failed to add separation profile entry:', saveResult?.error);
			}
		} catch (err) {
			console.error('[Separations] Error adding separation profile entry:', err);
		} finally {
			this.isLoadingAddSeparationDialog = false;
			this.cancelAddSeparationDialog();
		}
	}

	/*
	 * Style codes offered when EDITING a group: its own styles first (they are the ticked ones and
	 * belong at the top), then every other team style code, so a style removed earlier can be put
	 * back. Falls back to the group's own styles when the team list has not loaded — an empty team
	 * list must never shrink what the user can see.
	 */
	private styleCodeOptionsForEdit(graphicStyles: string[]): string[] {
		const current = (graphicStyles || [])
			.map((code) => String(code || '').trim())
			.filter(Boolean);
		const seen = new Set(current.map((code) => code.toUpperCase()));
		const rest: string[] = [];
		for (const raw of this.allTeamStyleCodes || []) {
			const code = String(raw || '').trim();
			if (!code || seen.has(code.toUpperCase())) {
				continue;
			}
			seen.add(code.toUpperCase());
			rest.push(code);
		}
		return [...current, ...rest];
	}

	private openSeparationActionDialog(
		mode: 'duplicate' | 'edit-new',
		graphicName: string,
		separation: Separation,
		isNew: boolean
	): void {
		const profileOpts = isNew
			? [...this.profileNamesFromSettings]
			: this.profileNamesFromSettings.indexOf(separation.profile) >= 0
				? [...this.profileNamesFromSettings]
				: [...this.profileNamesFromSettings, separation.profile];

		this.separationActionDialogMode = mode;
		this.separationActionDialogIsNew = isNew;
		this.separationActionDialogContext = isNew
			? { graphicName, separationId: -1, originalProfileName: '' }
			: {
				graphicName,
				separationId: separation.id,
				originalProfileName: separation.profile,
				groupId: separation.groupId
			};
		/*
		 * Which style codes the dialog offers as checkboxes.
		 *
		 * EDIT used to offer only the group's CURRENT styles, which made removal a one-way door once
		 * removals started sticking (2026-09-28): untick a style, OK, reopen Edit — and the style was
		 * no longer in the list to tick again. Edit now offers the group's styles FIRST, then the rest
		 * of the team's style codes, so the same dialog both removes and restores.
		 *
		 * DUPLICATE is deliberately left as-is: it pins the first option (its canSubmit treats
		 * styleCodeOptions[0] as the style that stays with the original and only lets the REST move),
		 * so padding that list with the whole team would change what the dialog means.
		 */
		const graphicStyles = isNew ? [] : this.stylesFor(separation, graphicName);
		this.separationActionDialogStyleCodes = isNew
			? [...this.allTeamStyleCodes]
			: mode === 'edit-new'
				? this.styleCodeOptionsForEdit(graphicStyles)
				: [...graphicStyles];
		this.separationActionDialogInitialProfile =
			isNew && profileOpts.length > 0 ? profileOpts[0] : separation.profile || (profileOpts[0] || '');
		this.separationActionDialogInitialStyles = isNew ? [] : [...graphicStyles];
		const path = isNew ? null : this.getSeparationPath(separation, graphicName);
		this.separationActionDialogHasFile = !!path;
		this.separationActionDialogInitialDuplicateAi = true;
		this.separationActionDialogInitialScaleEnabled = false;
		this.separationActionDialogInitialScalePercent = 100;
		this.separationActionDialogOpen = true;
		this.cdr.detectChanges();

		/*
		 * Show the scale this group already has. These were hard-coded to "off, 100", so reopening Edit
		 * after saving 120% showed 100 — the saved value was invisible and easy to wipe by pressing OK.
		 * Edit only: Duplicate is left as it was (user decision, 2026-10-02).
		 */
		if (!isNew && mode === 'edit-new' && !this.isRunningInBrowser) {
			const profile = separation.profile;
			this.savedScalePercentFor(graphicName, profile, separation.groupId).then((saved) => {
				/* Only if this dialog is still the one that asked. */
				const ctx = this.separationActionDialogContext;
				if (!this.separationActionDialogOpen || !ctx || ctx.graphicName !== graphicName || ctx.originalProfileName !== profile) {
					return;
				}
				if (saved != null) {
					this.separationActionDialogInitialScaleEnabled = true;
					this.separationActionDialogInitialScalePercent = saved;
					this.cdr.detectChanges();
				}
			});
		}
	}

	/*
	 * The graphic scale saved for one graphic + profile group (percent of original size), or null when
	 * none is set. First match, the same rule the host uses when it updates the entry.
	 */
	private async savedScalePercentFor(graphicName: string, profileName: string, groupId = ''): Promise<number | null> {
		try {
			const entries = await this.controller.readSeparationEntries();
			const g = String(graphicName || '').trim();
			const p = String(profileName || '').trim().toUpperCase();
			const gid = String(groupId || '').trim();
			const entry = entries.find(
				(e) =>
					e.graphicName === g &&
					String(e.profileName || '').trim().toUpperCase() === p &&
					String(e.groupId || '').trim() === gid
			);
			const pct = entry ? entry.graphicScalePercent : null;
			return pct != null && pct > 0 && pct !== 100 ? pct : null;
		} catch (e) {
			return null;
		}
	}

	/*
	 * Tell the user, at the bottom of the panel, why no garment silhouette (CAD) was placed — Prepare
	 * used to skip it silently, with the reason only in a debug field the log truncates (2026-10-02).
	 * Scoped to the new SEP document: Prepare switches to it a moment later, and an unscoped message
	 * would be wiped by that switch before anyone saw it. Cleared when a later Prepare does place one.
	 */
	private reportCadPlacement(result: any, graphicName: string): void {
		const id = 'separation-cad';
		const dbg = result?.cadPlacementDebug;
		const sepDocPath = String(result?.separatedDocumentPath || '');
		if (!dbg || dbg.placed === true) {
			this.dataIssues.clear(id);
			return;
		}
		const base = (p: string) => String(p || '').split(/[\\/]/).pop() || '';
		/* Show a path from its numbered job folder on ("04 ASSETS/PNG"), not the whole disk path. */
		const short = (p: string) => {
			const parts = String(p || '').split(/[\\/]/).filter(Boolean);
			const at = parts.findIndex((seg) => /^\d\d\s/.test(seg));
			return (at >= 0 ? parts.slice(at) : parts.slice(-2)).join('/');
		};
		const tried: string[] = Array.isArray(dbg.cadPngTriedPaths) ? dbg.cadPngTriedPaths : [];
		const names = Array.from(new Set(tried.filter((p) => /\.png$/i.test(p)).map(base)));
		const folders = Array.from(new Set(tried.filter((p) => !/\.png$/i.test(p)).map(short)));
		const team = String(this.teamCode || '').trim();

		let message: string;
		let detail = '';
		if (dbg.cadPngSource === 'not_found' || dbg.fileExists === false) {
			message = 'No garment silhouette (CAD) was placed for ' + graphicName + ': no matching CAD image was found.';
			const lookedFor = [
				names.length ? names.map((n) => '"' + n + '"').join(' or ') : '',
				team ? 'a PNG whose name contains "' + team + '"' : ''
			].filter(Boolean).join(', or ');
			detail = 'Looked for ' + (lookedFor || 'a CAD PNG') +
				(folders.length ? ' in ' + folders.join(', ') : ' (no 03 CADS or 04 ASSETS/PNG folder found)') + '.';
		} else if (dbg.cadsLayerFound === false) {
			message = 'No garment silhouette (CAD) was placed for ' + graphicName + ': the SEP template has no CADS layer to put it on.';
			detail = 'CAD image found: ' + base(dbg.cadPngPath);
		} else {
			message = 'No garment silhouette (CAD) was placed for ' + graphicName + '.';
			detail = String(dbg.message || 'Unknown reason') + (dbg.cadPngPath ? ' — ' + base(dbg.cadPngPath) : '');
		}
		this.leapSepsLog.logWarn('Separations', message + ' ' + detail, dbg);
		this.dataIssues.report(
			id,
			message,
			detail,
			sepDocPath || undefined,
			this.controller.buildPlaceMissingCadAction(id, message, sepDocPath || undefined)
		);
	}

	/*
	 * Scale the art Prepare just placed. A failure leaves the art at its original size, so it is never
	 * silent: the separation would otherwise come out at the wrong size with nothing to say why.
	 */
	private async applyPreparedScale(graphicName: string, percent: number | null, sepDocPath?: string): Promise<void> {
		if (percent == null || this.isRunningInBrowser) {
			return;
		}
		try {
			const res = await this.controller.scalePreparedGraphic(graphicName, percent);
			if (res?.success) {
				this.leapSepsLog.logInfo(
					'Separations',
					'Scaled "' + graphicName + '" to ' + percent + '% at Prepare' +
					(res.before && res.after
						? ' (' + Math.round(res.before[0]) + 'x' + Math.round(res.before[1]) + ' -> ' +
						Math.round(res.after[0]) + 'x' + Math.round(res.after[1]) + ' pt)'
						: '')
				);
				return;
			}
			const message = String(res?.error || 'Unknown error');
			this.leapSepsLog.logError('Separations', 'Graphic scale failed: ' + message, res);
			this.reportFailure(
				'separation-scale',
				'The graphic was NOT scaled to ' + percent + '% — it is at its original size. ' + message,
				undefined,
				sepDocPath
			);
		} catch (err: any) {
			const message = err?.message || String(err);
			this.leapSepsLog.logError('Separations', 'Graphic scale error: ' + message, err);
			this.reportFailure(
				'separation-scale',
				'The graphic was NOT scaled to ' + percent + '% — it is at its original size. ' + message,
				undefined,
				sepDocPath
			);
		}
	}

	cancelDeleteSeparationFile(): void {
		this.showDeleteSeparationFileConfirm = false;
		this.deleteSeparationFileContext = null;
		this.cdr.detectChanges();
	}

	confirmDeleteSeparationFile(): void {
		const ctx = this.deleteSeparationFileContext;
		this.showDeleteSeparationFileConfirm = false;
		this.deleteSeparationFileContext = null;
		this.cdr.detectChanges();
		if (!ctx || this.isRunningInBrowser) {
			return;
		}
		this.controller
			.deleteSeparationFile({
				graphicName: ctx.graphicName,
				profileName: ctx.profileName,
				filePath: ctx.filePath,
				groupId: ctx.groupId
			})
			.then((res) => {
				if (res?.success) {
					this.loadSeparationPaths();
				}
			})
			.catch(() => { });
	}

	cancelSeparationActionDialog(): void {
		this.separationActionDialogOpen = false;
		this.separationActionDialogContext = null;
		this.cdr.detectChanges();
	}

	async confirmSeparationActionDialog(result: SeparationProfileActionDialogResult): Promise<void> {
		const ctx = this.separationActionDialogContext;
		if (!ctx || this.isRunningInBrowser) {
			this.cancelSeparationActionDialog();
			return;
		}

		if (this.separationActionDialogIsNew) {
			const nextId =
				this.separations.length === 0 ? 1 : Math.max(...this.separations.map((s) => s.id)) + 1;
			this.separations = [
				...this.separations,
				{
					id: nextId,
					profile: result.profileName,
					styles: [...result.styleCodes],
					colors: [],
					sepFileName: '',
					isCreated: false
				}
			];
			this.separationActionDialogOpen = false;
			this.separationActionDialogContext = null;
			this.cdr.detectChanges();
			return;
		}

		const separation = this.findSeparationById(ctx.separationId);
		if (!separation) {
			this.cancelSeparationActionDialog();
			return;
		}

		let profileCode: string | null | undefined = undefined;
		if (result.profileName !== ctx.originalProfileName) {
			try {
				const codeRes = await this.controller.getProfileCodeFromName(result.profileName);
				if (codeRes?.success && codeRes.profileCode) {
					profileCode = String(codeRes.profileCode);
				}
			} catch {
				profileCode = null;
			}
		}

		const patch: any = {
			graphicName: ctx.graphicName,
			matchProfileName: ctx.originalProfileName,
			matchGroupId: ctx.groupId,
			profileName: result.profileName,
			styleCodes: result.styleCodes,
			duplicateAiFile: result.duplicateAiFile === true,
			scaleEnabled: result.scaleEnabled === true,
			scalePercent: result.scalePercent
		};
		if (profileCode != null) {
			patch.profileCode = profileCode;
		}

		/*
		 * A group that comes only from Styles.xlsx has no LEAPSeparationProfileData entry until it is
		 * first generated (or added by hand), and the host refuses to update an entry that does not
		 * exist. That made it impossible to set a scale — or any edit — BEFORE the first separation,
		 * which is exactly when a scale is wanted. Create the entry, then apply the edit to it.
		 */
		const NO_ENTRY = /No matching separation entry|LEAPSeparationProfileData not found/i;
		const mode = this.separationActionDialogMode;
		const updateCreatingIfMissing = async (): Promise<any> => {
			const first = await this.controller.updateSeparationProfileDataEntry(patch);
			if (first?.success || !NO_ENTRY.test(String(first?.error || '')) || mode !== 'edit-new') {
				return first;
			}
			const added = await this.controller.addSeparationProfileDataEntry({
				graphicName: ctx.graphicName,
				profileName: ctx.originalProfileName,
				styleCodes: result.styleCodes,
				profileCode: profileCode != null ? profileCode : null,
				separationGroupId: ctx.groupId
			});
			if (!added?.success) {
				return { success: false, error: added?.error || first?.error || 'Could not create the separation entry' };
			}
			this.leapSepsLog.logInfo('Separations', 'Edit: created the missing entry for ' + ctx.graphicName + ' / ' + ctx.originalProfileName);
			return this.controller.updateSeparationProfileDataEntry(patch);
		};

		updateCreatingIfMissing()
			.then((res) => {
				if (res?.success) {
					separation.profile = result.profileName;
					/*
					 * Record against THIS graphic only. Writing result.styleCodes onto the shared group
					 * (separation.styles) is what made an edit on one graphic show up on all of them.
					 */
					if (ctx.groupId) {
						/* A separate group owns its style list (see stylesFor). */
						separation.styles = [...result.styleCodes];
					} else {
						this.setStylesFor(ctx.graphicName, result.profileName, result.styleCodes);
					}
					this.separationActionDialogOpen = false;
					this.separationActionDialogContext = null;
					this.loadSeparationPaths();
					return;
				}
				/*
				 * A rejected edit used to do NOTHING visible — no banner, no log, dialog left open with
				 * the old styles still listed. That is indistinguishable from the edit having been
				 * silently undone, which is exactly the confusion this area already caused.
				 */
				const message = String(res?.error || 'Unknown error');
				this.leapSepsLog.logError('Separations', 'Edit separation failed: ' + message, res);
				this.reportFailure('separation-edit', 'Could not update the separation: ' + message);
			})
			.catch((err) => {
				const message = err?.message || String(err);
				this.leapSepsLog.logError('Separations', 'Edit separation error: ' + message, err);
				this.reportFailure('separation-edit', 'Could not update the separation: ' + message);
			});
	}

	checkAllGraphicFolders(): void {
		this.graphicOptions.forEach((graphic) => {
			this.checkGraphicFolderExists(graphic);
		});
	}

	/*
	 * Add Separation → Profile radio lists the profiles saved in Profiles.json (Separation Profile
	 * Settings), not the Profile column of Styles.xlsx — a name there that has no profile settings cannot be
	 * separated. Unlike loadProfileNamesFromSettings this also runs for standalone / NN Pro documents.
	 */
	private async loadAddSeparationProfileNames(): Promise<void> {
		try {
			const result: any = await this.controller.getSeparationProfiles();
			const names = result?.success && Array.isArray(result.profiles)
				? (result.profiles as any[]).map((p: any) => String((p && (p['Profile Name'] ?? p.profileName ?? p.name)) || '').trim())
				: [];
			this.addSeparationProfileNames = Array.from(new Set(names.filter(Boolean))).sort((a, b) => a.localeCompare(b));
			if (!result?.success) {
				this.leapSepsLog.logError('Separations', 'Add Separation: could not read Profiles.json: ' + String(result?.error || 'unknown error'));
			}
		} catch (err: any) {
			this.addSeparationProfileNames = [];
			this.leapSepsLog.logError('Separations', 'Add Separation: could not read Profiles.json: ' + (err?.message || String(err)));
		}
	}

	private async ensureStyleCatalogOptionsLoaded(): Promise<void> {
		if (this.isRunningInBrowser) return;

		this.isLoadingAddSeparationDialog = true;
		this.cdr.detectChanges();
		/* The dialog's Profile list: the profiles in Profiles.json, read fresh on every open. */
		await this.loadAddSeparationProfileNames();
		try {
			// React parity: load style list directly from SETTINGS/LEAP_SEPS/Data/Styles.xlsx.
			const catalogResult = await this.controller.getStylesCatalogFromExcel();
			if (catalogResult?.success && Array.isArray(catalogResult.styles) && catalogResult.styles.length > 0) {
				this.styleCatalogOptions = catalogResult.styles.map((item: any) => ({
					styleCode: String(item?.styleCode || '').trim(),
					profileName: String(item?.profileName || 'Unknown Profile').trim(),
					styleDesc: String(item?.styleDesc || '').trim()
				})).filter((item: AddSeparationDialogStyleOption) => !!item.styleCode);
				console.log('[Separations] Add dialog style catalog loaded from Styles.xlsx', {
					styleCatalogOptionsCount: this.styleCatalogOptions.length
				});
				return;
			}
			console.warn('[Separations] Styles.xlsx catalog load failed', {
				success: !!catalogResult?.success,
				error: catalogResult?.error ?? 'none'
			});

			// Fallback: legacy team-code + batch-excel flow.
			if (!this.teamCode || this.teamCode === '') {
				this.styleCatalogOptions = [];
				console.warn('[Separations] Add dialog style catalog unavailable (no teamCode + empty Styles.xlsx catalog)');
				return;
			}
			const styleResult = await this.controller.getStyleCodesFromExcel(this.teamCode, this.versionDocumentPath || undefined);
			if (!styleResult?.success || !Array.isArray(styleResult?.styleCodes) || styleResult.styleCodes.length === 0) {
				this.styleCatalogOptions = [];
				console.warn('[Separations] Add dialog style catalog: no style codes (fallback flow)', {
					success: !!styleResult?.success,
					count: styleResult?.styleCodes?.length ?? 0,
					error: styleResult?.error ?? 'none'
				});
				return;
			}
			const styleCodes = styleResult.styleCodes.map((sc: any) => String(sc || '').trim()).filter(Boolean);
			const profileResult = await this.controller.getProfileNamesFromExcel(styleCodes);
			const profileMap = profileResult?.success && profileResult?.profileMap ? profileResult.profileMap : {};
			this.styleCatalogOptions = styleCodes.map((styleCode: string) => ({
				styleCode,
				profileName: String(profileMap[styleCode] || 'Unknown Profile').trim(),
				styleDesc: ''
			}));
			console.log('[Separations] Add dialog style catalog loaded from fallback flow', {
				styleCatalogOptionsCount: this.styleCatalogOptions.length
			});
		} catch (err) {
			this.styleCatalogOptions = [];
			console.error('[Separations] Add dialog style catalog load error:', err);
		} finally {
			this.isLoadingAddSeparationDialog = false;
			this.cdr.detectChanges();
		}
	}

	checkGraphicFolderExists(graphic: string): void {
		if (!graphic || graphic.trim() === '') {
			this.graphicFolderStatus[graphic] = false;
			this.graphicFileStatus[graphic] = false;
			return;
		}

		this.isCheckingFolderMap[graphic] = true;
		this.controller
			.checkGraphicFolderExists(graphic)
			.then((result) => {
				if (result.success) {
					this.graphicFolderStatus[graphic] = result.folderExists || false;
					this.graphicFileStatus[graphic] = result.graphicsFileExists || false;
				} else {
					this.graphicFolderStatus[graphic] = false;
					this.graphicFileStatus[graphic] = false;
				}
			})
			.catch((err) => {
				this.graphicFolderStatus[graphic] = false;
				this.graphicFileStatus[graphic] = false;
			})
			.finally(() => {
				this.isCheckingFolderMap[graphic] = false;
				this.cdr.detectChanges();
			});
	}

	isFolderChecking(graphic: string): boolean {
		return !!this.isCheckingFolderMap[graphic];
	}

	getGraphicFolderStatus(graphic: string): boolean {
		return !!this.graphicFolderStatus[graphic];
	}

	getGraphicFileStatus(graphic: string): boolean {
		return !!this.graphicFileStatus[graphic];
	}

	getFileNameFromPath(path: string): string {
		if (!path) return '';
		const parts = path.split(/[/\\]/);
		return parts[parts.length - 1] || path;
	}

	hasUnknownProfile(separation: Separation): boolean {
		return separation.profile === 'Unknown Profile';
	}

	getMissingStyleCodes(separation: Separation, graphicName = ''): string[] {
		if (this.hasUnknownProfile(separation)) {
			/* Per-graphic when a graphic is named, so the warning lists the styles THIS graphic is missing. */
			return graphicName ? this.stylesFor(separation, graphicName) : separation.styles || [];
		}
		return [];
	}

	/** True when the separation's profile is not in Profiles.json (profile file missing or profile not added). */
	isProfileMissingInSettings(separation: Separation): boolean {
		if (!this.profileNamesLoaded || this.isRunningInBrowser) {
			return false;
		}
		const profileNameTrim = (separation.profile || '').trim();
		if (!profileNameTrim || profileNameTrim === 'Unknown Profile') {
			return false;
		}
		return !this.profileNamesFromSettings.some((n) => n === profileNameTrim);
	}

	/**
	 * True when the separation's profile has NO ink information in profile_ink_exceptions.json (the ink
	 * Excel has not been imported for that profile). Used to warn and to disable Generate Separations.
	 */
	isInkInfoMissingForProfile(separation: Separation): boolean {
		if (!this.inkInfoProfilesLoaded || this.isRunningInBrowser) {
			return false;
		}
		const profileNameTrim = (separation.profile || '').trim();
		if (!profileNameTrim || profileNameTrim === 'Unknown Profile') {
			return false;
		}
		/* Don't stack with the "profile missing from settings" message. */
		if (this.isProfileMissingInSettings(separation)) {
			return false;
		}
		const nameUpper = profileNameTrim.toUpperCase();
		const code = String(this.profileNameToCode[nameUpper] || '').trim().toUpperCase();
		const hasInkInfo =
			(!!code && this.inkInfoProfileCodes.has(code)) || this.inkInfoProfileNames.has(nameUpper);
		return !hasInkInfo;
	}

	openDocument(filePath: string): void {
		if (this.isRunningInBrowser) return;
		this.controller.openSeparationDocument(filePath);
	}

	handleDeleteAllPlates(): void {
		if (this.isRunningInBrowser) return;
		this.showDeleteAllConfirm = true;
		this.cdr.detectChanges();
	}

	cancelDeleteAllPlates(): void {
		this.showDeleteAllConfirm = false;
		this.cdr.detectChanges();
	}

	confirmDeleteAllPlates(): void {
		this.showDeleteAllConfirm = false;
		this.cdr.detectChanges();
		this.controller.deleteAllPlatesInSeparationDoc?.()
			?.then((res) => {
				if (res?.success && (window as any).__LEAP_SEPARATION_COLORS_REFRESH__) {
					(window as any).__LEAP_SEPARATION_COLORS_REFRESH__();
				}
			})
			?.catch(() => { });
	}

	handleRecreateAllPlates(): void {
		if (this.isRunningInBrowser) return;
		const meta = this.separatedDocInfo?.profileMetaData;
		const graphicName = meta?.graphicName ? String(meta.graphicName).trim() : '';
		if (!graphicName) return;
		this.showRecreateAllConfirm = true;
		this.cdr.detectChanges();
	}

	cancelRecreateAllPlates(): void {
		this.showRecreateAllConfirm = false;
		this.cdr.detectChanges();
	}

	confirmRecreateAllPlates(ev?: void | Record<string, boolean>): void {
		this.showRecreateAllConfirm = false;
		this.cdr.detectChanges();
		const meta = this.separatedDocInfo?.profileMetaData;
		const graphicName = meta?.graphicName ? String(meta.graphicName).trim() : '';
		if (!graphicName) return;

		const evRec = ev && typeof ev === 'object' ? (ev as Record<string, boolean>) : null;
		// Default to full cleanup (matching Create Separations) when no dialog state is provided.
		const cleanup = evRec
			? {
				deleteUnpaintedPaths: !!evRec['deleteUnpaintedPaths'],
				deleteLeftoverPaths: !!evRec['deleteLeftoverPaths']
			}
			: { deleteUnpaintedPaths: true, deleteLeftoverPaths: true };

		this.controller.deleteAllPlatesInSeparationDoc?.()
			?.then((delRes) => {
				if (delRes && !delRes.success) return undefined;
				return this.controller.recreatePlatesInActiveDocument?.(graphicName, cleanup);
			})
			?.then((recreateRes) => {
				if (recreateRes?.success) {
					if ((window as any).__LEAP_SEPARATION_COLORS_REFRESH__) {
						(window as any).__LEAP_SEPARATION_COLORS_REFRESH__();
					}
					if ((window as any).__LEAP_TAB_NAVIGATION__?.navigateToTab) {
						(window as any).__LEAP_TAB_NAVIGATION__.navigateToTab(2);
					}
				}
			})
			?.catch(() => { });
	}

	getCurrentSepGraphicName(): string {
		const name = this.separatedDocInfo?.profileMetaData?.graphicName;
		return name && name.trim() ? name.trim() : '';
	}

	getCurrentSepArtistDisplay(): string {
		const meta = this.separatedDocInfo?.profileMetaData;
		if (!meta) return '';
		const name = meta.artistName && String(meta.artistName).trim() ? String(meta.artistName).trim() : '';
		const initials = meta.artistInitials && String(meta.artistInitials).trim() ? String(meta.artistInitials).trim() : '';
		return name || initials || '';
	}

	getCurrentSepGeneratedLine(): string {
		const meta = this.separatedDocInfo?.profileMetaData;
		if (!meta) return '';
		const created = meta.createdDate;
		if (!created) return '';
		try {
			const d = new Date(created);
			if (isNaN(d.getTime())) return '';
			/* mm/dd/yyyy, matching the [DATE] token written into the separated document. */
			const dateStr = d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
			const timeStr = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
			const by = meta.artistInitials && meta.artistInitials.trim() ? meta.artistInitials.trim() : '';
			return by ? `${dateStr} at ${timeStr} by ${by}` : `${dateStr} at ${timeStr}`;
		} catch {
			return '';
		}
	}

	getSeparationPath(separation: Separation, graphicName: string): string | null {
		if (!graphicName || !separation.profile) {
			return null;
		}
		const profileName = separation.profile || '';
		/* A separate group's file is keyed "<graphic>_<profile>#<groupId>" so it never shows the
		   ordinary group's file (or vice versa); ordinary groups keep their exact old key. */
		const compositeKey = `${graphicName}_${profileName}` + (separation.groupId ? `#${separation.groupId}` : '');
		let separationPath = this.separationPaths[compositeKey] || null;

		if (!separationPath) {
			const graphicKeys = Object.keys(this.separationPaths);
			const matchingKey = graphicKeys.find((key) => {
				const keyLower = key.toLowerCase();
				const compositeLower = compositeKey.toLowerCase();
				return keyLower === compositeLower;
			});
			if (matchingKey) {
				separationPath = this.separationPaths[matchingKey];
			}
		}

		return separationPath;
	}

	toggleGraphic(graphic: string): void {
		if (this.expandedGraphics.has(graphic)) {
			this.expandedGraphics.delete(graphic);
		} else {
			this.expandedGraphics.add(graphic);
		}
	}

	isGraphicExpanded(graphic: string): boolean {
		return this.expandedGraphics.has(graphic);
	}
}
