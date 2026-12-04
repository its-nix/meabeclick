<script lang="ts">
 import BookingQuestions from '$lib/components/BookingQuestions.svelte';
 import type {PageData} from './$types';
 let {data}:{data:PageData}=$props();
</script>
<svelte:head><title>הכנת השיעור — מאה בקליק</title><meta name="robots" content="noindex" /></svelte:head>
<main dir="rtl"><h1 class="sr-only">הכנת השיעור</h1>{#key data.bookingId}<BookingQuestions bookingId={data.bookingId} />{/key}<a href="/portal">לדף האישי</a></main>
<style>main{padding:1rem;text-align:center;}.sr-only{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}</style>
