import { SUBJECT } from '../../subjects.ts';
import type { RunRuleContext } from '../learning-feedback/rules.ts';
import { templatesForSubject, templateFitsLevel } from '../plans/templates.ts';
import type { PreparationBrief } from './preparation-brief.ts';
import { curriculumGoalKeys } from './review-alignment.ts';

export function bookingRuleContext(brief: PreparationBrief | undefined, role: 'generator' | 'reviewer',
  artifactTypes: RunRuleContext['artifactTypes'] = ['slides', 'homework', 'game']): RunRuleContext {
  const subject = brief?.subject?.trim() ?? '';
  const curriculumSubject = subject === 'math' ? SUBJECT : subject;
  const level = brief?.level?.trim() ?? '';
  const units = /^(?:(כיתה י[אב]?) · )?([345]) יחידות$/u.exec(level);
  const templates = templatesForSubject(curriculumSubject).filter(template => {
    if (units) return template.id === `math-${units[2]}u` && (!units[1] || templateFitsLevel(template, units[1]));
    return templateFitsLevel(template, level);
  });
  const planTemplate = templates.find(template => template.id === brief?.planTemplateId);
  const intakeUnits = brief?.familyReported?.bagrutUnits;
  const intakeTemplate = templates.find(template => template.id === `math-${intakeUnits}u`);
  const template = planTemplate ?? intakeTemplate ?? (templates.length === 1 ? templates[0] : undefined);
  return {
    subject: curriculumSubject === SUBJECT ? 'math' : subject, templateId: template?.id ?? null,
    skillKeys: template && brief ? curriculumGoalKeys(brief, template) : [],
    artifactTypes, role,
  };
}
