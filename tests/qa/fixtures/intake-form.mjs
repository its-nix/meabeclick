import { mount } from 'svelte';
import BookingIntake from '../../../src/lib/components/BookingIntake.svelte';

mount(BookingIntake, {
  target: document.querySelector('form'),
  props: { intake: { studentId: 1, upcomingExamNote: 'Exam', materialLinks: ['https://example.org'] } },
});
