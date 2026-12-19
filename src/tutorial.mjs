export const tutorialVersion = 1;

const welcome = ['Welcome to Pure Pack Boxes', 'Follow an order from the customer’s purchase order through review and production. This quick tour won’t create or change any orders.'];
const desktopProgress = ['Track work', 'Open My work to see what needs attention and what’s overdue. The order desk shows company totals without sharing private payment details.'];
const intake = ['Add a purchase order', 'From Order desk, choose Add purchase order and upload the customer’s PO. Use manual entry if the file can’t be read.'];
const checking = ['Check the job card', 'Open Edit job card. Compare each line’s quantity and dimensions with the original PO. Click a warning to jump to the field. Confirm the source details and save for review.'];
const approval = ['Approve a job', 'Open a job marked Needs review and compare the details before approving. If anything is wrong, have the salesperson correct the job card first.'];

export function tutorialSteps(role, mobile = false) {
  if (mobile) return [
    welcome,
    ['See team progress', 'Read the company totals by status and see how many orders are overdue. This summary never lists client names or payments.'],
    ['Open My work', 'Expand My work to see items that need attention. Tap an item to open the matching order.'],
    ['Look up an order', 'Search or filter the orders your account can see, then tap one for its status, due date and product details. This phone view is read-only; use a desktop to make changes.']
  ];
  if (role === 'admin') return [
    welcome,
    ['Set up employee accounts', 'Open Employee accounts to create separate logins. Assign Moderator to reviewers and Salesperson to staff who add their own client orders.'],
    intake,
    checking,
    approval,
    ['Manage production and private records', 'Once approved, use Start production and then Mark completed as work moves along. Administrators and moderators can update private payments and the order owner.'],
    desktopProgress,
    ['Review staff performance', 'Open Staff performance to see each employee’s recorded orders, clients and review decisions.']
  ];
  if (role === 'moderator') return [
    welcome,
    ['Open the review inbox', 'Start in Review inbox, which shows jobs marked Needs review. Open an order to compare the PO details with the job card.'],
    approval,
    desktopProgress
  ];
  return [
    welcome,
    intake,
    checking,
    ['Follow up on returned cards', 'If a moderator returns a job, read their correction note and reopen Edit job card. Save the corrected card to send it back for review. Your order list shows only your own clients.'],
    desktopProgress
  ];
}
