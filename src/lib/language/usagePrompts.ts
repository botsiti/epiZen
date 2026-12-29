import { textIdentity } from '../text';

/**
 * Short, constrained retrieval cues paired with a communicative task. The model
 * illustrates one possible response. A learner judges the open task, never a regex.
 */
interface UsagePrompt {
  cue: string;
  answers: string[];
  transfer: string;
  model: string;
  check: string;
  explanation: string;
  distractors?: readonly string[];
}

const prompts = new Map<string, UsagePrompt[]>();

function add(
  concept: string, cue: string, answers: string[], transfer: string, model: string,
  check: string, explanation = check, distractors?: string[],
) {
  const key = textIdentity(concept);
  prompts.set(key, [...(prompts.get(key) ?? []), { cue, answers, transfer, model, check, explanation, distractors }]);
}

add('Present Simple Auxiliaries',
  'Where ___ your friend live?', ['does'],
  'Ask a friend what time their sister gets home.',
  'What time does your sister get home?',
  'After does, keep the main verb in its base form.');

add('Everyday Verb Phrases',
  'I ___ breakfast at home before work.', ['have', 'eat', 'make', 'cook'],
  'Tell a friend what you usually eat and when.',
  'I have toast and tea at seven.',
  'Use a present-tense verb with the food or meal.');

add('Basic Factual Scanning',
  'The shop opens at 10 and closes at 6. At 9 in the morning it is ___.', ['closed', 'shut'],
  'Swimming pool hours are 8 am to 5 pm. Tell a friend if you can swim at 6 pm and why.',
  'We can’t swim at six. The pool closes at five.',
  'Compare the time with the opening hours and give a reason.',
  'Nine in the morning is earlier than the opening time of ten.');

add('Past Continuous vs Simple Past',
  'We ___ cooking when the lights went out.', ['were'],
  'Tell a friend about a phone call that interrupted something you were doing.',
  'I was tying my shoes when the phone rang.',
  'Use was or were + -ing for the background activity and simple past for the interruption.');

add('Transport & Travel Collocations',
  'I need to ___ the last train home. It leaves in five minutes.', ['catch', 'take', 'get', 'board'],
  'Give a friend directions to your workplace by bus. Include the route and the stop.',
  'I take the number six bus and get off at the market.',
  'Use a natural verb with the vehicle and name a stop.');

add('Everyday Pragmatics',
  'You are late for lunch. “Could we ___ at one instead of twelve?”', ['meet', 'eat', 'start', 'get together'],
  'Ask a friend to move a call to another time. Suggest a time.',
  'Could we talk at four instead?',
  'Make a polite request and offer a specific alternative.');

add('Present Perfect Duration',
  'We have known each other ___ 2020.', ['since'],
  'Say how long you have lived somewhere. Give a length of time.',
  'I’ve lived here for three years.',
  'Use the present perfect for a continuing state and **for** with a duration.',
  'Use **since** with a starting point such as 2020.', ['for']);

add('Make vs Do Collocations',
  'It took us an hour to ___ a decision.', ['make', 'reach', 'come to'],
  'Update a teammate on yesterday’s research and today’s progress. Use both nouns.',
  'We did the research on Tuesday and made progress on the design today.',
  'Use **do** with research and **make** with progress. Check the tense of each verb.',
  'English pairs **make** with a decision. **Reach a decision** works too.', ['do', 'did']);

add('Concessive Clauses',
  '___ it was raining, we finished the game outside.', ['Although', 'Even though', 'Though', 'While', 'Despite the fact that'],
  'Recommend a place to a friend while admitting one drawback.',
  'Although the café is noisy, I’d still go there for the bread.',
  'State the drawback in a dependent clause and the recommendation in the main clause.');

add('Counterfactual Conditionals',
  'Use “leave”. If I ___ five minutes earlier, I would have caught the train.', ['had left', '’d left'],
  'A team missed a deadline. Explain what would have changed if they had tested earlier.',
  'If we had tested the update sooner, we would have met the deadline.',
  'For an unreal past, use if + had + past participle, then would or could have + past participle.',
  'Put **had left** in the imagined past condition. Save **would have** for the result.', ['would have left', 'left', 'had leave']);

add('Formal & Professional Register',
  'Use one neutral past-tense verb for “messed up”. A power cut ___ the delivery schedule.',
  ['disrupted', 'affected', 'delayed', 'upended', 'interrupted'],
  'Tell a client that a shipment is late. Include a revised delivery date.',
  'A customs delay has moved delivery to Thursday.',
  'Name the cause and give a concrete date in a neutral tone.',
  'A precise verb such as **disrupted** describes what happened in a neutral tone.');

add('Negative Inversion',
  'We had never seen a vote this close. Never before ___ a vote this close.', ['had we seen'],
  'Start with “Rarely” and describe something your team seldom does.',
  'Rarely do we launch a project without a trial.',
  'After a fronted negative adverb, put the auxiliary before the subject.',
  'After **Never before**, put **had** before **we**. The verb stays **seen**.', ['we had seen', 'had seen we', 'we have seen']);

add('Academic Hedging & Precision Verbs',
  'Use a verb meaning “reduce the harm”. The team added checks to ___ the risk of errors.',
  ['mitigate', 'reduce', 'minimise', 'minimize', 'limit', 'lower', 'lessen'],
  'Report a small study’s promising result without implying that it proves causation.',
  'The pilot suggests that shorter meetings may improve concentration.',
  'Choose a precise reporting verb and keep the strength of the claim proportional to the evidence.',
  '**Mitigate** means to reduce the severity or likelihood of harm.');

add('Pragmatic Hedging & Critique',
  'Use a modal to soften the critique. The proposal ___ underestimate the cost of training.',
  ['may', 'might', 'could'],
  'Point out a weakness in a colleague’s plan while acknowledging a strength.',
  'The timeline is clear, though the estimate may overlook the cost of support.',
  'Name a specific limitation and signal how certain you are.',
  'Use **may**, **might** or **could** to signal that the estimate is uncertain.');

add('Subjunctive & Formal Conditionals',
  '___ the board to approve the plan, construction could start in June.', ['Were'],
  'Write a formal contingency for a possible change in funding. Begin with “Should”.',
  'Should funding fall short, we will postpone the second phase.',
  'Put should before the subject and follow the subject with the base verb.',
  '**Were the board to approve** is a formal way of saying **if the board approved**.');

add('C2 Lexical Nuance',
  'Use a past-tense verb meaning “gave a false impression of”. Her measured tone ___ the urgency of her request.', ['belied'],
  'Describe an outward appearance that conceals the underlying reality.',
  'The simplicity of the menu belies the skill required to prepare each dish.',
  'Use belie when the outward sign gives a misleading impression of the reality.');

add('Stylistic Irony & Tone',
  'After two hours on hold, “What wonderfully prompt service!” is an example of verbal ___.', ['irony'],
  'Write a dry, ironic reaction to a supposedly simple form with forty pages.',
  'How considerate of them to keep the application to a mere forty pages.',
  'Let the literal praise clash with the inconvenient fact.');

add('Present Perfect Continuous',
  'Use “test”. The engineers ___ the prototype all morning and are still at work.',
  ['have been testing', '’ve been testing'],
  'Tell a colleague about a skill you started learning recently and are still practicing.',
  'I’ve been learning to draw since March.',
  'Use have or has been + -ing for an activity continuing into the present.');

add('Noun Preposition Collocations',
  'The new route had an immediate impact ___ traffic.', ['on', 'upon'],
  'Describe the effect a small change had on a routine.',
  'A later start had a noticeable effect on our morning traffic.',
  'Use effect on or impact on before the thing that changed.');

add('Verb Preposition Collocations',
  'The result depends ___ the weather.', ['on', 'upon'],
  'Explain which part of a plan depends on another person.',
  'Our opening date depends on the inspector’s approval.',
  'Put on or upon between depend and the condition.');

add('Comparative Structures',
  'Use “easy”. This puzzle is ___ than the last one.', ['easier'],
  'Compare two routes home using a short adjective.',
  'The river path is shorter than the main road.',
  'Use one comparative form and name both things being compared.');

add('Articles (a / an / the)',
  'I borrowed a bike yesterday. ___ bike had a red bell.', ['The'],
  'Introduce an object, then tell me one more thing about that same object.',
  'I found a coin. The coin had a hole in the middle.',
  'Use a or an to introduce the object and the to refer back to it.');

add('Countable vs Uncountable Nouns',
  'Use the noun related to “advise”. She gave me a useful piece of ___.', ['advice'],
  'Ask a colleague for two pieces of information about a meeting.',
  'Could you send me two pieces of information about the meeting - the time and the venue?',
  'Count the pieces and keep information singular.',
  'The noun is **advice**. Use **advise** for the verb.');

add('Past Perfect Sequencing',
  'Use “leave”. By the time I reached the platform, the train ___.', ['had already left', 'had left'],
  'Describe two past events. Start with the one that happened later.',
  'When I arrived, the shop had closed.',
  'Use had + past participle to mark the earlier event.');

add('Participle Clauses',
  'Use “finish”. ___ the report, Ana emailed it to her team.', ['Having finished', 'After finishing', 'On finishing'],
  'Describe two actions by the same person. Begin with a completed action using “Having”.',
  'Having checked the figures, I sent the invoice.',
  'The person doing the opening action must also be the subject of the main clause.');

add('Discourse Clefting & Focus',
  'It was the delay ___ worried us most.', ['that', 'which'],
  'Emphasize who spotted a problem using a sentence that starts with “It was”.',
  'It was the intern who spotted the error.',
  'Put the person after It was, then follow with who or that and the action.',
  'Use **that** to connect the highlighted fact with the rest of the sentence.');

add('Natural Verb Choice',
  'Could you ___ a photo of us?', ['take', 'snap', 'get'],
  'Ask someone to take a picture and send it to you.',
  'Could you take a picture of the receipt and send it to me?',
  'Use a natural verb with picture and make the second request clear.');

add('Natural Idioms & Phrases',
  'I’m running late. Can we call it a ___ and finish tomorrow?', ['day'],
  'End a long meeting politely with an expression about stopping for today.',
  'Let’s call it a day and pick this up tomorrow.',
  'Use call it a day in a situation where the work is stopping.');

add('Spelling & Punctuation',
  'Choose the possessive form of “they”. The musicians packed ___ instruments.', ['their'],
  'Tell someone where a group left an object that belongs to them.',
  'The hikers left their packs by the door.',
  'Use their before the object the group owns.');

// Later reviews change both the setting and the part of the construction to retrieve.
add('Counterfactual Conditionals',
  'Use “open”. If I had packed the keys, I ___ the door myself.',
  ['could have opened', 'would have opened', 'might have opened'],
  'A friend missed a concert because the ticket sold out. Explain how they could have avoided that.',
  'She could have seen the band if she had booked her ticket earlier.',
  'For an imaginary past result, use could or would have + past participle. The if clause can come last.');

add('Counterfactual Conditionals',
  'I missed the bus this morning. If I ___ it, I would be at work now.',
  ['hadn’t missed', 'had not missed'],
  'Imagine that a decision last year changed where you work now. Describe the alternative.',
  'If I had taken that job, I would be living in Dublin now.',
  'The cause is in the past. Use had + past participle, then would + a present result.');

add('Negative Inversion',
  'We rarely see a river freeze this early. Rarely ___ a river freeze this early.',
  ['do we see'],
  'Begin with “Not only” and describe two things your team achieved last week.',
  'Not only did we finish early, but we also cut costs.',
  'Use **Not only + did + subject + base verb**. Keep ordinary word order in the second clause.',
  'After **Rarely**, use **do we see** to invert a present-tense statement.', ['we see', 'we do see']);

add('Negative Inversion',
  'I understood the joke only later. Only later ___ the joke.',
  ['did I understand'],
  'Describe a rule for a secure office. Start with “Under no circumstances”.',
  'Under no circumstances should visitors enter the archive alone.',
  'The limiting phrase comes first, then the modal verb, the subject and the base verb.',
  'After **Only later**, use **did + subject + base verb** to invert the simple past.', ['I understood', 'did I understood']);

add('Make vs Do Collocations',
  'I need to ___ some research before choosing a laptop.', ['do', 'conduct', 'carry out'],
  'Describe a decision that your team reached after completing some work.',
  'We did the calculations before we made a decision.',
  'Check your verb with each noun. Use do for the calculations and make for the decision.',
  'The phrase is **do research**. In a formal report, **conduct research** also works.', ['make']);

add('Formal & Professional Register',
  'In a client update, replace “got” with one precise verb. We ___ your request on Monday.',
  ['received', 'acknowledged'],
  'Write to a colleague about a late report. Ask for the missing part and give a deadline.',
  'Could you send the final figures by Thursday so we can publish the report?',
  'Make a specific request, give a deadline and explain the reason.',
  '**Received** tells the client that the request reached you.');

export function usagePrompt(concept: string, stage = 1): (UsagePrompt & { varies: boolean }) | undefined {
  const versions = prompts.get(textIdentity(concept));
  if (!versions?.length) return undefined;
  const item = versions[(Math.max(1, Math.round(stage)) - 1) % versions.length]!;
  return { ...item, varies: versions.length > 1 };
}
