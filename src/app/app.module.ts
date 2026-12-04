import { DragDropModule } from '@angular/cdk/drag-drop';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BrowserModule } from '@angular/platform-browser';

import { OverlayModule } from '@angular/cdk/overlay';

import { AppComponent } from './app.component';
import { DataIssueBannerComponent } from './components/data-issue-banner/data-issue-banner.component';
import { ButtonComponent } from './components/button/button.component';
import { CheckboxComponent } from './components/checkbox/checkbox.component';
import { ConfirmDialogComponent } from './components/confirm-dialog/confirm-dialog.component';
import { CompoundPlateModalComponent } from './components/compound-plate-modal/compound-plate-modal.component';
import { DropdownComponent } from './components/dropdown/dropdown.component';
import { EditSeparationModalComponent } from './components/edit-separation-modal/edit-separation-modal.component';
import { SeparationProfileActionDialogComponent } from './components/separation-profile-action-dialog/separation-profile-action-dialog.component';
import { EditSeparationProfileModalComponent } from './components/edit-separation-profile-modal/edit-separation-profile-modal.component';
import { ExportSeparationsModalComponent } from './components/export-separations-modal/export-separations-modal.component';
import { ExportSeparationsFormComponent } from './components/export-separations-form/export-separations-form.component';
import { ExportSettingsSectionComponent } from './components/export-settings-section/export-settings-section.component';
import { ExportComponent } from './pages/export/export.component';
import { ExportResultsModalComponent } from './components/export-results-modal/export-results-modal.component';
import { PostscriptSetupAlertComponent } from './components/postscript-setup-alert/postscript-setup-alert.component';
import { PostscriptSetupDetailComponent } from './components/postscript-setup-detail/postscript-setup-detail.component';
import { ReportProblemComponent } from './components/report-problem/report-problem.component';
import { ExportSettingsPanelComponent } from './components/export-settings-panel/export-settings-panel.component';
import { LayerStackVisualizationComponent } from './components/layer-stack-visualization/layer-stack-visualization.component';
import { LinkColorsModalComponent } from './components/link-colors-modal/link-colors-modal.component';
import { ProfilesTableComponent } from './components/profiles-table/profiles-table.component';
import { SeparationProfilesPanelComponent } from './components/separation-profiles-panel/separation-profiles-panel.component';
import { SubMenuComponent } from './components/sub-menu/sub-menu.component';
import { TabNavigatorComponent } from './components/tab-navigator/tab-navigator.component';
import { GraphicsComponent } from './pages/graphics/graphics.component';
import { SeparationColorsComponent } from './pages/separation-colors/separation-colors.component';
import { SeparationsComponent } from './pages/separations/separations.component';
import { SettingsComponent } from './pages/settings/settings.component';

import { ComboBoxComponent } from './components/combo-box/combo-box.component';
import { RadioComponent } from './components/radio/radio.component';
import { AddSeparationDialogComponent } from './components/add-separation-dialog/add-separation-dialog.component';
import { CreateGraphicModalComponent } from './components/create-graphic-modal/create-graphic-modal.component';
/* Standalone (non-LEAP) separation page — reached via the Graphics "+" button. */
import { StandaloneSeparationComponent } from './pages/standalone-separation/standalone-separation.component';
import { ControllerService } from './services/controller.service';

@NgModule({
 declarations: [
		DataIssueBannerComponent,
  AppComponent,
  TabNavigatorComponent,
  SubMenuComponent,
  ButtonComponent,
  ConfirmDialogComponent,
  ComboBoxComponent,
  RadioComponent,
  AddSeparationDialogComponent,
  CreateGraphicModalComponent,
  DropdownComponent,
  EditSeparationModalComponent,
  SeparationProfileActionDialogComponent,
  CompoundPlateModalComponent,
  LayerStackVisualizationComponent,
  CheckboxComponent,
  LinkColorsModalComponent,
  ProfilesTableComponent,
  SeparationProfilesPanelComponent,
  EditSeparationProfileModalComponent,
  ExportSeparationsModalComponent,
  ExportSeparationsFormComponent,
  ExportSettingsSectionComponent,
  ExportComponent,
  ExportResultsModalComponent,
  PostscriptSetupAlertComponent,
  PostscriptSetupDetailComponent,
  ReportProblemComponent,
  ExportSettingsPanelComponent,
  SeparationColorsComponent,
  GraphicsComponent,
  SeparationsComponent,
  SettingsComponent,
  StandaloneSeparationComponent
 ],
 imports: [BrowserModule, FormsModule, DragDropModule, OverlayModule],
 providers: [ControllerService],
 bootstrap: [AppComponent]
})
export class AppModule { }
