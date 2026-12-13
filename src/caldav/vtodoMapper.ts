import { buildLinkedDescription, stripGeneratedLinks, readCalendarLink, planObsidianLink, ObsidianLinkFormat } from '../utils/obsidianDescriptionLink';
/**
 * Represents a CalDAV calendar object (VTODO)
 */
export interface CalendarObject {
  data: string;
  etag?: string;
  url: string;
}

import ICAL from 'ical.js';
import { encodeAlarm, decodeAlarm, type AlarmSpec } from '../utils/reminders';
import { appendLinkedContext, splitLinkedContext } from '../utils/linkedContext';
import { planStatusWrite, statusFromVTODO, encodeAbyssSymbol, decodeAbyssSymbol } from './statusPlan';
import { projectionSignature, interoperableProjection, type AbyssWireProperty } from '../tasks/abyssProjection';
import { nativeEntries, nativeEntryKey, syncProjectionEntries } from '../tasks/abyssInbound';
import { projectEntries } from '../tasks/abyssProjects';
import { referenceEntries } from '../tasks/abyssReferences';
import { CommonTask } from '../sync/types';
import { extractInlineTags, stripInlineTags } from '../utils/inlineTags';

/** Fields returned by vtodoToTask — everything except uid, which is extracted separately */
type VTODOTaskFields = Omit<CommonTask, 'uid'>;

/**
 * The RRULE value serializer from ical.js' iCalendar design set. We drive it
 * directly (instead of the `ICAL.Recur` object) so the rule survives as a
 * verbatim string: `Recur.toString()` reorders parts, but `fromICAL`/`toICAL`
 * preserve the author's original order. `design.*.value` is typed `any`, so we
 * pin the two functions we use to a concrete shape here.
 */
interface RecurValueDesign {
  fromICAL(value: string): object;
  toICAL(value: object): string;
}
const RECUR_DESIGN = (ICAL.design.icalendar.value as Record<string, RecurValueDesign>).recur;

/**
 * Maps between CommonTask fields and CalDAV VTODO iCalendar format.
 *
 * Parsing and serialization are delegated to ical.js (the Thunderbird engine):
 * it owns line folding/unfolding, text escaping, VALUE=DATE handling and
 * component scoping, so task fields are only ever read from the VTODO
 * component — never from a sibling VTIMEZONE or a nested VALARM.
 */
export class VTODOMapper {
  private linkFormat: ObsidianLinkFormat = 'raw';
  setLinkFormat(format: ObsidianLinkFormat): void { this.linkFormat = format; }
  private extendedFields = false;
  setExtendedFields(enabled: boolean): void { this.extendedFields = enabled; }
  /**
   * Convert a CommonTask to a VTODO iCalendar string.
   *
   * @param task The common task
   * @param uid The CalDAV UID (reused on update, freshly generated on create)
   * @param existingData The untouched server VTODO body on the update/complete
   *   path. When present the plugin mutates only its own properties on the
   *   parsed component tree and lets every foreign property and sub-component
   *   (VALARM, non-parent RELATED-TO, X-*, VTIMEZONE, …) pass through verbatim. When
   *   absent a fresh VTODO is built from scratch.
   * @returns VTODO iCalendar string
   */
  taskToVTODO(task: Omit<CommonTask, 'uid'>, uid: string, existingData?: string): string {
    return existingData
      ? this.mergeIntoExisting(task, existingData)
      : this.buildFreshVTODO(task, uid);
  }

  private buildFreshVTODO(task: Omit<CommonTask, 'uid'>, uid: string): string {
    const calendar = new ICAL.Component(['vcalendar', [], []]);
    calendar.updatePropertyWithValue('version', '2.0');
    calendar.updatePropertyWithValue('prodid', '-//Obsidian//Tasks CalDAV Sync//EN');

    const vtodo = new ICAL.Component('vtodo');
    calendar.addSubcomponent(vtodo);
    vtodo.updatePropertyWithValue('uid', uid);
    this.applyOwnedProperties(vtodo, task, false);

    return calendar.toString();
  }

  /**
   * Round-trip write: parse the server body, mutate only the plugin-owned
   * properties on its VTODO component, and serialize. Because every edit is
   * scoped to the VTODO component, a sibling VTIMEZONE rule's DTSTART can never
   * be mistaken for the task's DTSTART, and foreign lines/sub-components are
   * preserved and folded by ical.js rather than hand-spliced.
   */
  private mergeIntoExisting(task: Omit<CommonTask, 'uid'>, existingData: string): string {
    // ICAL.parse returns jCal typed as `any`; a component's jCal is an array.
    const root = new ICAL.Component(ICAL.parse(existingData) as unknown[]);
    const vtodo = root.name === 'vtodo' ? root : (root.getFirstSubcomponent('vtodo') ?? root);
    this.applyOwnedProperties(vtodo, task, true);
    return root.toString();
  }

  /**
   * Set every plugin-owned property on the VTODO component. On the update path
   * (`isUpdate`) the server's value is preserved for the few properties the
   * plugin can't fully own: an already-open STATUS and PERCENT-COMPLETE on
   * metadata edits, and the time-of-day/TZID of DUE and DTSTART.
   */
  private applyOwnedProperties(vtodo: ICAL.Component, task: Omit<CommonTask, 'uid'>, isUpdate: boolean): void {
    const now = ICAL.Time.fromJSDate(new Date(), true);
    vtodo.updatePropertyWithValue('dtstamp', now);
    vtodo.updatePropertyWithValue('last-modified', now);
    vtodo.updatePropertyWithValue('summary', task.title);

    const projectedBody = appendLinkedContext(task.body,task.linkedContext);
    const placement = task.obsidianLinkPlacement ?? (task.obsidianUrl ? 'both' : undefined);
    const format = task.obsidianLinkFormat ?? this.linkFormat;
    if (placement !== undefined) {
      const current = readCalendarLink(this.stringValue(vtodo,'description'), this.stringValue(vtodo,'url') || undefined);
      const plan = planObsidianLink({url:task.obsidianUrl, sourceUrl:task.obsidianSourceUrl, previousUrl:task.previousObsidianUrl, placement, format}, current);
      this.setOrRemove(vtodo, 'description', buildLinkedDescription(projectedBody, plan.descriptionUrl, format));
      if (plan.changeUrl) this.setOrRemove(vtodo, 'url', plan.url ?? '');
    } else {
      this.setOrRemove(vtodo, 'description', this.buildDescription(projectedBody, task.obsidianUrl));
    }

    this.applyStatus(vtodo, task.status, isUpdate);
    this.applyProjection(vtodo,task.abyssProjection,task.managedProjectionBefore,task.abyssProjectImport===true);
    if (task.abyssStatusSymbol !== undefined) this.setOrRemove(vtodo, 'x-obsidian-status-symbol', encodeAbyssSymbol(task.abyssStatusSymbol));
    // DUE and DTSTART carry the plugin's date-only values; DTSTART is the
    // scheduled date (⏳) that CalDAV clients plan by. The start date (🛫) has
    // no CalDAV counterpart and never syncs.
    const managedTime = task.timeOfDay !== undefined;
    const managesStart = task.abyssStartDate !== undefined;
    const explicitStart = task.abyssStartDate ?? null;
    const dtstart = explicitStart ?? task.scheduledDate;
    // Keep an explicit earliest start distinct from a planned work date.
    // The marker disambiguates legacy records (DTSTART meant scheduled).
    if (managesStart) {
      this.setOrRemove(vtodo, 'x-obsidian-dtstart-role', explicitStart ? 'START' : '');
      this.setOrRemove(vtodo, 'x-obsidian-scheduled-date', explicitStart ? task.scheduledDate ?? '' : '');
    }
    const splitClock = !!(explicitStart && task.scheduledDate && explicitStart !== task.scheduledDate)
      || !!(dtstart && task.dueDate);
    const nativeClock = managedTime && !splitClock ? task.timeOfDay : managedTime ? null : undefined;
    const clockOnDue = !dtstart && !!task.dueDate;
    this.applyDate(vtodo, 'due', task.dueDate, clockOnDue ? nativeClock : managedTime && splitClock ? null : undefined);
    this.applyDate(vtodo, 'dtstart', dtstart, clockOnDue ? undefined : nativeClock);
    if (managedTime) this.setOrRemove(vtodo, 'x-obsidian-time', splitClock || (!dtstart && !task.dueDate) ? task.timeOfDay ?? '' : '');
    if (task.createdDate !== undefined) this.applyCreatedDate(vtodo, task.createdDate);
    if (task.cancelledDate !== undefined) this.setOrRemove(vtodo, 'x-obsidian-cancelled-date', task.cancelledDate ?? '');
    if (task.durationMinutes !== undefined) {
      // RFC 10051: effort is not a deadline window. Keep a foreign DURATION
      // unless the new DUE/DTSTART combination makes it invalid.
      vtodo.removeAllProperties('estimated-duration');
      vtodo.removeAllProperties('x-obsidian-duration');
      if (task.dueDate || !dtstart) vtodo.removeAllProperties('duration');
      vtodo.updatePropertyWithValue('x-obsidian-estimate-managed', '1');
      if (task.durationMinutes && task.durationMinutes > 0) {
        // ical.js versions predating RFC 10051 treat this property as unknown.
        // Its canonical wire value is a duration, not a quoted/text-escaped field.
        vtodo.updatePropertyWithValue('estimated-duration', ICAL.Duration.fromSeconds(task.durationMinutes * 60).toString());
      }
    }
    this.applyReminders(vtodo,task.reminders,task.managedRemindersBefore,task.title);
    this.applyCompletion(vtodo, task.status === 'DONE' ? task.completedDate : null);
    vtodo.updatePropertyWithValue('priority', this.mapPriorityToVTODO(task.priority));
    // Completion-relative recurrence belongs to the source provider. A standard
    // RRULE advances from its calendar anchor, not the actual completion day.
    this.applyRecurrence(vtodo, task.recurrenceWhenDone ? '' : task.recurrenceRule);
    if(task.managedCompletionRelativeBefore && this.stringValue(vtodo,'x-obsidian-recurrence-when-done')==='TRUE')
      vtodo.removeAllProperties('x-obsidian-recurrence-when-done');
    if (task.completionPolicy !== undefined) this.setOrRemove(vtodo,'x-obsidian-on-completion',task.completionPolicy ?? '');
    if (task.completionPolicyExplicit !== undefined) this.setOrRemove(vtodo,'x-obsidian-on-completion-explicit',task.completionPolicyExplicit ? 'TRUE' : '');
    this.applyCategories(vtodo, task.tags);
    this.applyParent(vtodo, task.parentUid);
    this.applyDependencies(vtodo, task.dependencyUids, task.managedDependencyIds);
  }

  /** Read standard DISPLAY alarms only when their semantics can be represented.
   * Other actions, unknown parameters and richer metadata remain server-owned. */
  private supportedAlarm(alarm:ICAL.Component):string|undefined {
    if(String(alarm.getFirstPropertyValue('action')).toUpperCase()!=='DISPLAY')return undefined;
    if(alarm.getAllProperties().some(p=>!['action','trigger','description','repeat','duration'].includes(p.name)))return undefined;
    const triggerProperty=alarm.getFirstProperty('trigger');
    const trigger=triggerProperty?.getFirstValue();
    if(!triggerProperty||Object.keys(triggerProperty.jCal[1] as object).some(k=>k!=='related'))return undefined;
    let spec:AlarmSpec;
    if(trigger instanceof ICAL.Time&&!trigger.isDate&&trigger.toString().endsWith('Z')){
      spec={at:trigger.toJSDate().toISOString()};
    }else if(trigger instanceof ICAL.Duration){
      const related=String(triggerProperty.getParameter('related')??'START').toUpperCase();
      if(related!=='START'&&related!=='END')return undefined;
      spec={relative:related==='END'?'due':'start',seconds:trigger.toSeconds()};
    }else return undefined;
    const repeat=alarm.getFirstPropertyValue('repeat'),duration=alarm.getFirstPropertyValue('duration');
    if(repeat!==null||duration!==null){
      if(typeof repeat!=='number'||!Number.isSafeInteger(repeat)||repeat<=0||!(duration instanceof ICAL.Duration)||duration.toSeconds()<=0)return undefined;
      spec.repeat=repeat;spec.interval=duration.toSeconds();
    }
    return encodeAlarm(spec);
  }

  private readReminders(component:ICAL.Component):string[]{
    return [...new Set(component.getAllSubcomponents('valarm').map(a=>this.supportedAlarm(a)).filter((v):v is string=>!!v))].sort();
  }

  private applyReminders(component:ICAL.Component, desired:string[]|undefined, baseline:string[]|undefined, title:string):void{
    if(desired===undefined&&baseline===undefined)return;
    const wanted=new Set(desired??[]);
    const prior=new Set(baseline??[]);
    const present=new Set<string>();
    for(const alarm of component.getAllSubcomponents('valarm')){
      const value=this.supportedAlarm(alarm);
      if(!value)continue;
      if(prior.has(value)&&!wanted.has(value)) component.removeSubcomponent(alarm);
      else present.add(value);
    }
    for(const value of wanted){
      if(present.has(value))continue;
      const spec=decodeAlarm(value);
      if(!spec)throw new Error('Invalid reminder: '+value);
      const alarm=new ICAL.Component('valarm');
      alarm.updatePropertyWithValue('action','DISPLAY');
      const trigger=new ICAL.Property('trigger');
      if('at' in spec){
        trigger.resetType('date-time');
        trigger.setValue(ICAL.Time.fromJSDate(new Date(spec.at),true));
      }else{
        const start=component.getFirstPropertyValue('dtstart');
        const end=component.getFirstPropertyValue('due');
        if(spec.relative==='start'&&!start)throw new Error('Relative start reminder requires DTSTART');
        if(spec.relative==='due'&&!end&&!(start&&component.getFirstPropertyValue('duration')))throw new Error('Relative due reminder requires DUE or DTSTART with DURATION');
        trigger.resetType('duration');
        trigger.setParameter('related',spec.relative==='due'?'END':'START');
        trigger.setValue(ICAL.Duration.fromSeconds(spec.seconds));
      }
      alarm.addProperty(trigger);
      alarm.updatePropertyWithValue('description',title);
      if(spec.repeat&&spec.interval){
        alarm.updatePropertyWithValue('repeat',spec.repeat);
        alarm.updatePropertyWithValue('duration',ICAL.Duration.fromSeconds(spec.interval));
      }
      component.addSubcomponent(alarm);
    }
  }

  private isDependency(property: ICAL.Property): boolean {
    return String(property.getParameter('reltype')).toUpperCase() === 'DEPENDS-ON' && property.type !== 'uri';
  }

  private extractDependencies(vtodo: ICAL.Component): string[] {
    return [...new Set(vtodo.getAllProperties('related-to').filter(p=>this.isDependency(p)).map(p=>p.getFirstValue()).filter((value): value is string=>typeof value==='string' && !!value))];
  }

  private applyDependencies(vtodo: ICAL.Component, ids?: string[], managed?: string[]): void {
    if (ids === undefined) return;
    const known = new Set([...(managed ?? []), ...ids]);
    for (const property of vtodo.getAllProperties('related-to')) {
      if (!this.isDependency(property)) continue;
      const value = property.getFirstValue();
      if ((typeof value === 'string' && known.has(value)) || property.getParameter('x-obsidian-managed') === 'TRUE') vtodo.removeProperty(property);
    }
    for (const id of new Set(ids)) {
      const property = new ICAL.Property('related-to',vtodo);
      property.setParameter('reltype','DEPENDS-ON');
      property.setParameter('x-obsidian-managed','TRUE');
      property.setValue(id);
      vtodo.addProperty(property);
    }
  }

  /** Undefined leaves a foreign parent untouched; null explicitly detaches. */
  private applyParent(vtodo: ICAL.Component, parentUid: string | null | undefined): void {
    if (parentUid === undefined) return;
    for (const property of vtodo.getAllProperties('related-to')) {
      if (this.isParentRelation(property)) vtodo.removeProperty(property);
    }
    if (parentUid) {
      const property = new ICAL.Property('related-to', vtodo);
      property.setParameter('reltype', 'PARENT');
      property.setValue(parentUid);
      vtodo.addProperty(property);
    }
  }

  private isParentRelation(property: ICAL.Property): boolean {
    const relation = property.getParameter('reltype');
    return !relation || String(relation).toUpperCase() === 'PARENT';
  }

  private extractParent(vtodo: ICAL.Component): string | undefined {
    const parent = vtodo.getAllProperties('related-to').find(p => this.isParentRelation(p));
    const value = parent?.getFirstValue();
    return typeof value === 'string' && value ? value : undefined;
  }

  private projectionNames = ['comment','link','attach','refid','x-obsidian-time-entry','x-obsidian-tracked-ms','x-obsidian-project'];
  private projectionValue(name:string,p:ICAL.Property):AbyssWireProperty {
    let value=String(p.getFirstValue());
    // Older ical.js versions do not know X-property defaults. Accept a
    // standards-escaped TEXT payload when it arrived as unknown, without
    // changing ordinary literal text or blindly stripping backslashes.
    if(name==='x-obsidian-time-entry'||name==='x-obsidian-project'){
      try{JSON.parse(value);}catch{
        if(p.type!=='text'){
          const design=(ICAL.design.icalendar.value as Record<string,{fromICAL?:(s:string)=>string}>).text;
          const decoded=design.fromICAL?.(value)??value;
          try{JSON.parse(decoded);value=decoded;}catch{/* preserve malformed foreign data */}
        }
      }
    }
    return {name,type:name==='link'||name==='attach'?'uri':'text',value,...(p.getParameter('x-obsidian-timestamp')?{timestamp:String(p.getParameter('x-obsidian-timestamp'))}:{})};
  }
  private applyProjection(vtodo: ICAL.Component, values?: AbyssWireProperty[], baseline?: AbyssWireProperty[], projectImport=false): void {
    if(values===undefined)return;
    // Unmarked native values are adopted only after a successful baseline.
    // Unknown or unrelated foreign values/parameters remain untouched.
    const remaining=interoperableProjection(values);
    const previous=[...syncProjectionEntries(baseline===undefined?undefined:interoperableProjection(baseline)),...(projectImport?projectEntries(baseline):[])];
    for(const name of this.projectionNames) for(const prop of vtodo.getAllProperties(name)) {
      if(prop.getParameter('x-obsidian-managed')==='TRUE'){vtodo.removeProperty(prop);continue;}
      if(name==='x-obsidian-time-entry'||name==='x-obsidian-tracked-ms')continue;
      const value=this.projectionValue(name,prop);
      const signature=nativeEntries([value]).length?nativeEntryKey(value):projectionSignature([value]);
      const desired=remaining.findIndex(p=>(nativeEntries([p]).length?nativeEntryKey(p):projectionSignature([p]))===signature);
      if(desired>=0){remaining.splice(desired,1);continue;}
      const owned=previous.findIndex(p=>(nativeEntries([p]).length?nativeEntryKey(p):projectionSignature([p]))===signature);
      if(owned>=0){previous.splice(owned,1);vtodo.removeProperty(prop);}
    }
    for(const value of remaining) {
      if(!this.projectionNames.includes(value.name))continue;
      const params:Record<string,string>={'x-obsidian-managed':'TRUE'};
      if(value.timestamp)params['x-obsidian-timestamp']=value.timestamp;
      vtodo.addProperty(new ICAL.Property([value.name,params,value.type,value.value],vtodo));
    }
  }
  private readProjection(vtodo: ICAL.Component): AbyssWireProperty[] {
    const project=projectEntries(['refid','x-obsidian-project'].flatMap(name=>vtodo.getAllProperties(name).map(p=>this.projectionValue(name,p))));
    return this.projectionNames.flatMap(name=>vtodo.getAllProperties(name).filter(p=>name==='comment'||name==='x-obsidian-time-entry'||referenceEntries([this.projectionValue(name,p)]).length>0||project.some(x=>projectionSignature([x])===projectionSignature([this.projectionValue(name,p)]))||p.getParameter('x-obsidian-managed')==='TRUE').map(p=>this.projectionValue(name,p)));
  }

  private setOrRemove(vtodo: ICAL.Component, name: string, value: string): void {
    if (value) {
      vtodo.updatePropertyWithValue(name, value);
    } else {
      vtodo.removeAllProperties(name);
    }
  }

  /** Apply the shared status transition; preserve foreign open progress. */
  private applyStatus(vtodo: ICAL.Component, status: CommonTask['status'], isUpdate: boolean): void {
    const rawProgress = vtodo.getFirstPropertyValue('percent-complete');
    const plan = planStatusWrite(this.stringValue(vtodo, 'status'), status, isUpdate, this.extendedFields, typeof rawProgress === 'number' ? rawProgress : null);
    if (plan.status !== undefined) vtodo.updatePropertyWithValue('status', plan.status);
    if (plan.resetProgress) vtodo.removeAllProperties('percent-complete');
    if (plan.progress !== undefined) vtodo.updatePropertyWithValue('percent-complete', plan.progress);
    if (status === 'DONE') vtodo.updatePropertyWithValue('percent-complete', 100);
  }

  /**
   * Write a date-only value, preserving the time-of-day and TZID of an existing
   * DATE-TIME property so a server's `DUE;TZID=…:…T…` keeps its clock time and
   * zone and is only moved to the new calendar day. The existing property is
   * read off the VTODO component, never a document-wide search, so a sibling
   * VTIMEZONE rule's DTSTART cannot be picked up. A date-only or absent existing
   * value is written as VALUE=DATE; removing the date removes the property.
   */
  private applyDate(vtodo: ICAL.Component, name: string, date: string | null, clock?: string | null): void {
    if (!date) {
      vtodo.removeAllProperties(name);
      return;
    }

    const existing = vtodo.getFirstProperty(name);
    const existingTime = existing?.getFirstValue();
    if (clock === null) {
      vtodo.removeAllProperties(name);
      vtodo.updatePropertyWithValue(name, this.toDateValue(date));
      return;
    }
    if (existing && existingTime instanceof ICAL.Time && !existingTime.isDate) {
      const [year, month, day] = date.split('-').map(Number);
      existingTime.year = year;
      existingTime.month = month;
      existingTime.day = day;
      if (clock) {
        const [hour, minute] = clock.split(':').map(Number);
        existingTime.hour = hour; existingTime.minute = minute; existingTime.second = 0;
      }
      existing.setValue(existingTime);
      return;
    }

    vtodo.removeAllProperties(name);
    if (clock) {
      const [year, month, day] = date.split('-').map(Number);
      const [hour, minute] = clock.split(':').map(Number);
      vtodo.updatePropertyWithValue(name, ICAL.Time.fromData({year, month, day, hour, minute, second: 0, isDate: false}));
    } else vtodo.updatePropertyWithValue(name, this.toDateValue(date));
  }

  /**
   * On completion, anchor and format the completion instant ourselves (issue
   * #43) — ical.js only serializes the already-resolved UTC instant — and force
   * PERCENT-COMPLETE to 100. While the task is open, COMPLETED is cleared but
   * PERCENT-COMPLETE is left untouched so a server's in-progress value survives.
   */
  private applyCompletion(vtodo: ICAL.Component, completedDate: string | null): void {
    if (!completedDate) {
      vtodo.removeAllProperties('completed');
      return;
    }
    vtodo.updatePropertyWithValue(
      'completed',
      ICAL.Time.fromJSDate(this.toCompletedInstant(completedDate), true),
    );
    vtodo.removeAllProperties('percent-complete');
    vtodo.updatePropertyWithValue('percent-complete', 100);
  }

  private applyRecurrence(vtodo: ICAL.Component, rule: string): void {
    vtodo.removeAllProperties('rrule');
    if (rule) {
      vtodo.addProperty(this.buildRecurrenceProperty(rule, vtodo));
    }
  }

  private applyCategories(vtodo: ICAL.Component, tags: string[]): void {
    vtodo.removeAllProperties('categories');
    if (tags.length === 0) return;
    const categories = new ICAL.Property('categories', vtodo);
    categories.setValues(tags);
    vtodo.addProperty(categories);
  }

  /**
   * Convert VTODO iCalendar object to CommonTask fields (minus uid).
   * @param vtodo The CalDAV calendar object containing VTODO
   */
  vtodoToTask(vtodo: CalendarObject): VTODOTaskFields {
    const component = this.parseVTODO(vtodo.data);

    // Inline #tags in SUMMARY (written by older plugin versions or other
    // clients) move into tags[], so corrupted tasks heal instead of gaining
    // a duplicate tag on every sync — issue #114.
    const summary = this.stringValue(component, 'summary');
    const description=splitLinkedContext(this.stripObsidianLinks(this.stringValue(component,'description')));
    const parentUid = this.extractParent(component);
    const rawProgress=component.getFirstPropertyValue('percent-complete');
    const progress=typeof rawProgress==='number'?rawProgress:null;
    const wireStatus=this.stringValue(component,'status');

    return {
      title: stripInlineTags(summary) || 'Untitled Task',
      status: statusFromVTODO(wireStatus, this.extendedFields,progress),
      dueDate: this.extractDate(component, 'due'),
      scheduledDate: this.extendedFields && this.stringValue(component, 'x-obsidian-dtstart-role') === 'START' ? this.readDateExtension(component, 'x-obsidian-scheduled-date') : this.extractDate(component, 'dtstart'),
      startDate: null,
      completedDate: this.extractDateTime(component, 'completed'),
      priority: this.mapPriorityFromVTODO(this.stringValue(component, 'priority') || '0') as CommonTask['priority'],
      recurrenceRule: this.extractRecurrence(component),
      tags: this.dedupeTags([...this.extractCategories(component), ...extractInlineTags(summary)]),
      body: description.body,
      ...(this.readReminders(component).length?{reminders:this.readReminders(component)}:{}),
      ...(description.context===undefined?{}:{linkedContext:description.context}),
      calendarLink: readCalendarLink(this.stringValue(component,'description'), this.stringValue(component,'url') || undefined),
      ...(progress===null?{}:{percentComplete:progress}),
      ...(this.extendedFields ? { abyssProjection:interoperableProjection(this.readProjection(component)), legacyTimerProjection:['x-obsidian-time-entry','x-obsidian-tracked-ms'].some(name=>component.getAllProperties(name).some(p=>p.getParameter('x-obsidian-managed')==='TRUE')), ...this.readExtendedFields(component), recurrenceWhenDone: this.stringValue(component,'x-obsidian-recurrence-when-done') === 'TRUE', completionPolicy: this.readCompletionPolicy(component), completionPolicyExplicit: this.stringValue(component,'x-obsidian-on-completion-explicit') === 'TRUE', dependencyUids: this.extractDependencies(component), caldavDependencyIds: this.extractDependencies(component), abyssStatusSymbol: decodeAbyssSymbol(this.stringValue(component, 'x-obsidian-status-symbol')), abyssStartDate: this.stringValue(component, 'x-obsidian-dtstart-role') === 'START' ? this.extractDate(component, 'dtstart') : null, createdDate: this.localDateFromInstant(this.extractDateTime(component, 'created')), cancelledDate: this.readDateExtension(component, 'x-obsidian-cancelled-date') } : {}),
      ...(parentUid ? { parentUid } : {}),
    };
  }

  /**
   * Extract UID from VTODO data
   */
  extractUID(data: string): string {
    return this.stringValue(this.parseVTODO(data), 'uid');
  }

  /**
   * Extract LAST-MODIFIED timestamp from VTODO data
   * Returns ISO 8601 string or null if not present
   */
  extractLastModified(data: string): string | null {
    return this.extractDateTime(this.parseVTODO(data), 'last-modified');
  }

  /**
   * Parse iCalendar data and return its VTODO component. Accepts both a full
   * VCALENDAR wrapper and a bare VTODO. Falls back to an empty component so
   * callers still read defaults from VTODO-less input.
   */
  private parseVTODO(data: string): ICAL.Component {
    // ICAL.parse returns jCal typed as `any`; a component's jCal is an array.
    const root = new ICAL.Component(ICAL.parse(data) as unknown[]);
    if (root.name === 'vtodo') return root;
    return root.getFirstSubcomponent('vtodo') ?? new ICAL.Component('vtodo');
  }

  /** First property value as a string, '' when the property is absent. */
  private stringValue(component: ICAL.Component, name: string): string {
    const value = component.getFirstPropertyValue(name);
    return value === null ? '' : String(value);
  }

  private readExtendedFields(component: ICAL.Component): {timeOfDay: string | null; durationMinutes: number | null} {
    const date = component.getFirstPropertyValue('dtstart') ?? component.getFirstPropertyValue('due');
    const estimate = component.getFirstPropertyValue('estimated-duration');
    const legacy = component.getFirstPropertyValue('duration');
    const legacyExtension = this.stringValue(component, 'x-obsidian-duration');
    const managed = this.stringValue(component, 'x-obsidian-estimate-managed') === '1';
    let minutes = 0;
    if (estimate !== null) {
      // Accept both typed duration values and raw strings from older ical.js.
      try {
        const value = estimate instanceof ICAL.Duration ? estimate : ICAL.Duration.fromString(String(estimate));
        minutes = value.toSeconds() / 60;
      } catch { /* malformed estimate is not a deadline */ }
    } else if (!managed && legacyExtension) minutes = Number(legacyExtension);
    else if (!managed && legacy instanceof ICAL.Duration) minutes = legacy.toSeconds() / 60;
    const clock = this.stringValue(component, 'x-obsidian-time') || (date instanceof ICAL.Time && !date.isDate ? this.pad(date.hour, 2) + ':' + this.pad(date.minute, 2) : '');
    return {timeOfDay: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock) ? clock : null, durationMinutes: Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null};
  }

  private readCompletionPolicy(component: ICAL.Component): 'keep'|'delete'|null {
    const value = this.stringValue(component,'x-obsidian-on-completion');
    return value === 'keep' || value === 'delete' ? value : null;
  }

  private readDateExtension(component: ICAL.Component, name: string): string | null {
    const value = this.stringValue(component, name);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  }

  private localDateFromInstant(value: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    return `${this.pad(date.getFullYear(), 4)}-${this.pad(date.getMonth()+1, 2)}-${this.pad(date.getDate(), 2)}`;
  }

  private applyCreatedDate(vtodo: ICAL.Component, value: string | null): void {
    if (!value) { vtodo.removeAllProperties('created'); return; }
    if (this.localDateFromInstant(this.extractDateTime(vtodo, 'created')) === value) return;
    vtodo.updatePropertyWithValue('created', ICAL.Time.fromJSDate(this.toCompletedInstant(value), true));
  }

  /** A date-only ICAL.Time from a 'YYYY-MM-DD' string, emitted as VALUE=DATE. */
  private toDateValue(date: string): ICAL.Time {
    const [year, month, day] = date.split('-').map(Number);
    return ICAL.Time.fromData({ year, month, day, isDate: true });
  }

  /**
   * Read a date property as 'YYYY-MM-DD', taking only the calendar-day portion
   * of VALUE=DATE, TZID and datetime forms alike.
   */
  private extractDate(component: ICAL.Component, name: string): string | null {
    const time = component.getFirstPropertyValue(name);
    if (!(time instanceof ICAL.Time)) return null;
    return `${this.pad(time.year, 4)}-${this.pad(time.month, 2)}-${this.pad(time.day, 2)}`;
  }

  /** Read a datetime property as 'YYYY-MM-DDTHH:MM:SSZ' from its wall-clock components. */
  private extractDateTime(component: ICAL.Component, name: string): string | null {
    const time = component.getFirstPropertyValue(name);
    if (!(time instanceof ICAL.Time) || time.isDate) return null;
    return (
      `${this.pad(time.year, 4)}-${this.pad(time.month, 2)}-${this.pad(time.day, 2)}` +
      `T${this.pad(time.hour, 2)}:${this.pad(time.minute, 2)}:${this.pad(time.second, 2)}Z`
    );
  }

  /**
   * The RRULE is stored and round-tripped as a verbatim string (issue #8): the
   * plugin translates natural-language recurrence elsewhere and never mutates
   * the rule, so read it straight from the value serializer rather than an
   * `ICAL.Recur` object (whose `toString()` reorders the parts).
   */
  private extractRecurrence(component: ICAL.Component): string {
    const property = component.getFirstProperty('rrule');
    if (!property) return '';
    return RECUR_DESIGN.toICAL(property.jCal[3] as object);
  }

  private buildRecurrenceProperty(rule: string, parent: ICAL.Component): ICAL.Property {
    return new ICAL.Property(['rrule', {}, 'recur', RECUR_DESIGN.fromICAL(rule)], parent);
  }

  /**
   * Extract categories (tags). ical.js unescapes and splits multi-value
   * CATEGORIES; multiple CATEGORIES lines are concatenated, as servers emit both.
   */
  private extractCategories(component: ICAL.Component): string[] {
    return component.getAllProperties('categories').flatMap((property) => property.getValues() as string[]);
  }

  /**
   * Map Obsidian priority to VTODO priority (0-9, where 1 is highest)
   */
  private mapPriorityToVTODO(priority: string): number {
    switch (priority) {
      case 'highest':
        return 1;
      case 'high':
        return 3;
      case 'medium':
        return 5;
      case 'low':
        return 7;
      case 'lowest':
        return 9;
      default:
        return 0; // undefined
    }
  }

  /**
   * Map VTODO priority to Obsidian priority
   */
  private mapPriorityFromVTODO(priorityStr: string): string {
    const priority = parseInt(priorityStr);

    if (priority === 0) return 'none';
    if (priority <= 2) return 'highest';
    if (priority <= 4) return 'high';
    if (priority <= 6) return 'medium';
    if (priority <= 8) return 'low';
    return 'lowest';
  }

  /** Case-insensitive, order-preserving dedupe — Obsidian treats tags case-insensitively. */
  private dedupeTags(tags: string[]): string[] {
    const seen = new Set<string>();
    return tags.filter((tag) => {
      const key = tag.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private pad(value: number, length: number): string {
    return String(value).padStart(length, '0');
  }

  /**
   * Resolve a CommonTask completedDate to the instant written as COMPLETED.
   * Obsidian completion is date-only (✅ YYYY-MM-DD) with no time; anchor it
   * at local noon so the UTC timestamp maps back to the same local calendar
   * day in any timezone (round-trip safe). A full datetime is already an
   * instant and is preserved as-is. See issue #43.
   */
  private toCompletedInstant(completedDate: string): Date {
    if (/^\d{4}-\d{2}-\d{2}$/.test(completedDate)) {
      const [year, month, day] = completedDate.split('-').map(Number);
      return new Date(year, month - 1, day, 12, 0, 0);
    }
    return new Date(completedDate);
  }

  private buildDescription(body: string, obsidianUrl?: string): string {
    return buildLinkedDescription(body, obsidianUrl, this.linkFormat);
  }

  private stripObsidianLinks(body: string): string {
    return stripGeneratedLinks(body);
  }
}
