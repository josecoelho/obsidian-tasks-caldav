import { App, Modal, Notice } from 'obsidian';
import { SyncResult } from '../sync/syncEngine';
import { CommonTask, Conflict, SyncChange, ConflictDecision, ConflictChoice, ConflictDecisions } from '../sync/types';
import { taskFields, compactTaskFields, tableTaskFields, taskFieldValue, changedTaskFields, redactedTask } from './taskFields';

export class SyncResultModal extends Modal {
  private results: SyncResult[];
  private isDryRun: boolean;
  private onApply?: (decisions:Readonly<Record<string,ConflictDecisions>>) => Promise<SyncResult[]>;
  private decisions:Record<string,Record<string,ConflictDecision>>=Object.create(null) as Record<string,Record<string,ConflictDecision>>;

  constructor(app: App, results: SyncResult[], isDryRun: boolean, onApply?: (decisions:Readonly<Record<string,ConflictDecisions>>) => Promise<SyncResult[]>) {
    super(app);
    this.results = results;
    this.isDryRun = isDryRun;
    this.onApply = onApply;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass('sync-modal');

    this.setTitle(this.isDryRun ? 'Sync preview (dry run)' : 'Sync results');

    for (const result of this.results) {
      this.renderCalendarSection(contentEl, result);
    }

    this.renderActions(contentEl);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderCalendarSection(container: HTMLElement, result: SyncResult): void {
    const section = container.createDiv({ cls: 'sync-calendar-section' });
    section.createEl('h3', { text: result.calendarName, cls: 'sync-calendar-heading' });

    this.renderSummary(section, result);

    const details = result.details;

    if (details.obsidianTasks || details.caldavTasks || details.baselineTasks) {
      this.renderSection(section, 'Inputs', (el) => {
        if (details.obsidianTasks) {
          el.createEl('h4', { text: `Obsidian tasks (${details.obsidianTasks.length})` });
          this.renderTaskTable(el, details.obsidianTasks);
        }
        if (details.caldavTasks) {
          el.createEl('h4', { text: `Calendar tasks (${details.caldavTasks.length})` });
          this.renderTaskTable(el, details.caldavTasks);
        }
        if (details.baselineTasks) {
          el.createEl('h4', { text: `Baseline tasks (${details.baselineTasks.length})` });
          this.renderTaskTable(el, details.baselineTasks);
        }
      }, true);
    }

    const hasChanges = details.toObsidian.length > 0 || details.toCalDAV.length > 0;
    if (hasChanges) {
      this.renderSection(section, result.success?(this.isDryRun?'Planned changes':'Applied changes'):'Planned changes (sync failed; may be partial)', (el) => {
        if (details.toObsidian.length > 0) {
          el.createEl('h4', { text: `→ Obsidian (${details.toObsidian.length})` });
          this.renderChanges(el, details.toObsidian);
        }
        if (details.toCalDAV.length > 0) {
          el.createEl('h4', { text: `→ Calendar (${details.toCalDAV.length})` });
          this.renderChanges(el, details.toCalDAV);
        }
      }, false);
    }

    if (details.sentWire?.length) {
      this.renderSection(section, 'Accepted calendar writes (raw VTODO)', el=>{
        for (const item of details.sentWire ?? []) {
          const wire = el.createEl('details');
          wire.createEl('summary',{text:item.uid});
          wire.createEl('pre',{text:item.data,cls:'sync-wire-data'});
        }
      },true);
    }
    if (details.calendarReadback) {
      this.renderSection(section, 'Calendar readback after sync', el=>this.renderTaskTable(el,details.calendarReadback ?? []),true);
    } else if (details.readbackError) {
      section.createEl('p',{text:'Calendar readback unavailable: '+details.readbackError,cls:'sync-summary-error'});
    }

    if (details.conflictDetails.length > 0) {
      this.renderSection(section, `Conflicts (${details.conflictDetails.length})`, (el) => {
        this.renderConflicts(el, details.conflictDetails,result.calendarKey);
      }, false);
    }

    if (result.success && !hasChanges && details.conflictDetails.length === 0) {
      section.createEl('p', {
        text: 'Everything is in sync. No changes needed.',
        cls: 'sync-no-changes',
      });
    }
  }

  private renderSummary(container: HTMLElement, result: SyncResult): void {
    const summary = container.createDiv({ cls: 'sync-summary' });

    const parts: string[] = [];

    const toObs = result.created.toObsidian + result.updated.toObsidian + result.deleted.toObsidian;
    if (toObs > 0) {
      const segments: string[] = [];
      if (result.created.toObsidian) segments.push(`${result.created.toObsidian} created`);
      if (result.updated.toObsidian) segments.push(`${result.updated.toObsidian} updated`);
      if (result.deleted.toObsidian) segments.push(`${result.deleted.toObsidian} deleted`);
      parts.push(`→ Obsidian: ${segments.join(', ')}`);
    }

    const toCal = result.created.toCalDAV + result.updated.toCalDAV + result.deleted.toCalDAV;
    if (toCal > 0) {
      const segments: string[] = [];
      if (result.created.toCalDAV) segments.push(`${result.created.toCalDAV} created`);
      if (result.updated.toCalDAV) segments.push(`${result.updated.toCalDAV} updated`);
      if (result.deleted.toCalDAV) segments.push(`${result.deleted.toCalDAV} deleted`);
      parts.push(`→ Calendar: ${segments.join(', ')}`);
    }

    if (result.conflicts > 0) {
      parts.push(`${result.conflicts} conflict${result.conflicts > 1 ? 's' : ''}`);
    }

    if (parts.length === 0) {
      parts.push('No changes');
    }

    for (const part of parts) {
      const badge = summary.createSpan({ cls: 'sync-summary-item' });
      badge.textContent = part;
    }

    if (!result.success) {
      const errorBadge = summary.createSpan({ cls: 'sync-summary-item sync-summary-error' });
      errorBadge.textContent = `Error: ${result.message}`;
    }
  }

  private renderSection(
    container: HTMLElement,
    title: string,
    buildContent: (el: HTMLElement) => void,
    collapsed: boolean,
  ): void {
    const details = container.createEl('details', { cls: 'sync-section' });
    if (!collapsed) {
      details.setAttribute('open', '');
    }
    details.createEl('summary', { text: title, cls: 'sync-section-title' });
    const content = details.createDiv({ cls: 'sync-section-content' });
    buildContent(content);
  }

  private renderTaskTable(container: HTMLElement, tasks: CommonTask[]): void {
    if (tasks.length === 0) {
      container.createEl('p', { text: 'No tasks', cls: 'sync-empty' });
      return;
    }

    const toolbar = container.createDiv({cls:'sync-table-toolbar'});
    const toggle = toolbar.createEl('button',{text:'Show all columns'});
    const search = toolbar.createEl('input',{type:'search',placeholder:'Filter tasks by title or ID'});
    search.setAttribute('aria-label','Filter tasks');
    const scroll = container.createDiv({cls:'sync-table-scroll'});
    scroll.setAttribute('tabindex','0');
    scroll.setAttribute('aria-label','Task fields (horizontal scroll)');
    const table = scroll.createEl('table',{cls:'sync-task-table'});
    let all = false;
    const render = () => {
      table.empty();
      const columns = all ? tableTaskFields : compactTaskFields;
      const head = table.createEl('thead').createEl('tr');
      for (const field of columns) head.createEl('th',{text:field.label});
      head.createEl('th',{text:'Details'});
      const body = table.createEl('tbody');
      const query=search.value.trim().toLowerCase();
      for (const task of tasks.filter(item=>(item.title+' '+item.uid).toLowerCase().includes(query))) {
        const row=body.createEl('tr');
        for (const field of columns) {
          const value=taskFieldValue(task,field.key);
          const short=value.length>100 ? value.slice(0,100)+'…' : value;
          row.createEl('td',{text:short,attr:{title:value}});
        }
        const detail=row.createEl('td').createEl('details');
        detail.createEl('summary',{text:'Full task'});
        detail.addEventListener('toggle',()=>{if(detail.open&&!detail.querySelector('dl'))this.renderTaskDetail(detail,task);});
      }
    };
    toggle.addEventListener('click',()=>{all=!all;toggle.setText(all?'Show compact columns':'Show all columns');render();});
    search.addEventListener('input',render);
    render();
  }

  private renderChanges(container: HTMLElement, changes: SyncChange[]): void {
    const list = container.createDiv({ cls: 'sync-changes' });

    for (const change of changes) {
      const item = list.createDiv({ cls: 'sync-change-item' });

      const badge = item.createSpan({ cls: `sync-badge sync-badge-${change.type}` });
      badge.textContent = change.type;

      const desc = item.createSpan({ cls: 'sync-change-desc' });
      desc.textContent = change.task.title;

      const uid = item.createSpan({ cls: 'sync-change-uid' });
      uid.textContent = this.truncateUid(change.task.uid);
      uid.setAttribute('title', change.task.uid);

      const full = item.createEl('details');
      full.createEl('summary',{text:'Full task'});
      this.renderTaskDetail(full,change.task);
      if (change.type === 'update' && change.previousVersion) {
        const diff = this.describeChanges(change.previousVersion, change.task);
        if (diff) {
          const diffEl = item.createDiv({ cls: 'sync-change-diff' });
          diffEl.textContent = diff;
        }
      }
    }
  }

  private renderConflicts(container: HTMLElement, conflicts: Conflict[],calendarKey?:string): void {
    for (const conflict of conflicts) {
      const conflictEl = container.createDiv({ cls: 'sync-conflict' });

      conflictEl.createEl('h5', { text: `Task: ${conflict.uid}` });
      if(conflict.unresolved){
        conflictEl.createEl('p',{text:conflict.reason??'Review required; this task was not changed.'});
        if(conflict.commentCopies){
          for(const [name,entries] of [['Description',conflict.commentCopies.description],['Comment field',conflict.commentCopies.field]] as const){
            conflictEl.createEl('h6',{text:name});
            conflictEl.createEl('pre',{text:entries.map(p=>(p.timestamp?p.timestamp+': ':'')+p.value).join('\n')});
          }
        }
        if(calendarKey&&conflict.decisionKey&&conflict.choices?.length){
          const select=conflictEl.createEl('select');
          select.setAttribute('aria-label','Resolve conflict for '+conflict.obsidianVersion.title);
          select.createEl('option',{text:'Leave unresolved',value:''});
          const labels:Record<ConflictChoice,string>={'obsidian-wins':'Use Obsidian version','caldav-wins':'Use calendar version','description-wins':'Use description comments','comment-wins':'Use comment field'};
          for(const choice of conflict.choices)select.createEl('option',{text:labels[choice],value:choice});
          select.addEventListener('change',()=>{
            const decisions=this.decisions[calendarKey]??(this.decisions[calendarKey]=Object.create(null) as Record<string,ConflictDecision>);
            if(!select.value)delete decisions[conflict.uid];
            else decisions[conflict.uid]={key:conflict.decisionKey!,choice:select.value as ConflictChoice};
          });
        }
      }

      const grid = conflictEl.createDiv({ cls: 'sync-conflict-grid' });

      const obsCol = grid.createDiv({ cls: 'sync-conflict-col' });
      obsCol.createEl('h6', { text: 'Obsidian' });
      if(conflict.missingSide==='obsidian')obsCol.createEl('p',{text:'Deleted'});
      else this.renderTaskDetail(obsCol, conflict.obsidianVersion);

      const calCol = grid.createDiv({ cls: 'sync-conflict-col' });
      calCol.createEl('h6', { text: 'Calendar' });
      if(conflict.missingSide==='calendar')calCol.createEl('p',{text:'Deleted'});
      else this.renderTaskDetail(calCol, conflict.caldavVersion);

      const baseCol = grid.createDiv({ cls: 'sync-conflict-col' });
      baseCol.createEl('h6', { text: 'Baseline' });
      this.renderTaskDetail(baseCol, conflict.baselineVersion);
    }
  }

  private renderTaskDetail(container: HTMLElement, task: CommonTask): void {
    const dl = container.createEl('dl', { cls: 'sync-task-detail' });
    for (const field of taskFields) {
      dl.createEl('dt',{text:field.label});
      dl.createEl('dd',{text:taskFieldValue(task,field.key),cls:'sync-field-value'});
    }
  }

  private renderActions(container: HTMLElement): void {
    const actions = container.createDiv({ cls: 'sync-actions' });

    if (this.onApply && (this.isDryRun||this.results.some(r=>r.details.conflictDetails.some(c=>c.unresolved)))) {
      const applyBtn = actions.createEl('button', {
        text: this.isDryRun?'Apply changes':'Apply selected resolutions',
        cls: 'mod-cta',
      });
      applyBtn.addEventListener('click', () => {
        applyBtn.disabled = true;
        applyBtn.textContent = 'Applying...';
        this.onApply!(this.decisions)
          .then((results) => {
            this.close();
            new SyncResultModal(this.app, results, false,this.onApply).open();
          })
          .catch(() => {
            applyBtn.textContent = 'Apply changes';
            applyBtn.disabled = false;
          });
      });
    }

    const copyBtn=actions.createEl('button',{text:'Copy redacted diagnostics'});
    copyBtn.addEventListener('click',()=>{
      const safe=this.results.map(result=>{
        const details=result.details;
        const changes=(items:SyncChange[])=>items.map(item=>({type:item.type,task:redactedTask(item.task)}));
        return {success:result.success,created:result.created,updated:result.updated,deleted:result.deleted,
          conflicts:result.conflicts,readbackAvailable:details.calendarReadback!==undefined,acceptedPayloadCount:details.sentWire?.length??0,
          obsidian:details.obsidianTasks?.map(redactedTask),calendar:details.caldavTasks?.map(redactedTask),
          baseline:details.baselineTasks?.map(redactedTask),readback:details.calendarReadback?.map(redactedTask),
          toObsidian:changes(details.toObsidian),toCalendar:changes(details.toCalDAV)};
      });
      void navigator.clipboard.writeText(JSON.stringify(safe,null,2)).then(()=>new Notice('Redacted sync diagnostics copied')).catch(()=>new Notice('Could not access clipboard'));
    });
    const closeBtn = actions.createEl('button', { text: 'Close' });
    closeBtn.addEventListener('click', () => this.close());
  }

  private truncateUid(uid: string): string {
    if (uid.length <= 12) return uid;
    return uid.substring(0, 8) + '…';
  }

  private describeChanges(prev: CommonTask, curr: CommonTask): string {
    return changedTaskFields(prev,curr).join(', ');
  }
}
