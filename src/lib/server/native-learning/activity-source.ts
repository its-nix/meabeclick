import type {VisualLesson} from '../../learning/deck/model.ts';
import {nativeActivitySource} from './activities.ts';
import {practiceActivityRef,practiceActivitySource} from './coverage-practice.ts';
import {driveGameRef,driveGameSource} from './game-versions.ts';

/** What a staff preview address points at: the sample, a lesson's own draft, a report's practice, or one version of a game file in Drive.
 * `bookingId` is the lesson whose tutor may open it, null for the owner-only sample. `read` is asked again whenever freshness matters. */
export function staffActivity(id:string):{bookingId:number|null;read:()=>{bundle:VisualLesson;version:string}|null}{
 const practice=practiceActivityRef(id);
 if(practice)return {bookingId:practice.bookingId,read:()=>practiceActivitySource(practice.bookingId,practice.releaseId,practice.version)};
 const drive=driveGameRef(id);
 if(drive)return {bookingId:drive.bookingId,read:()=>driveGameSource(drive)};
 return {bookingId:id==='sample'?null:Number(id),read:()=>nativeActivitySource(id)};
}
