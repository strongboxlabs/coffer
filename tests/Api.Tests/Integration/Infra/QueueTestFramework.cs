using System.Reflection;

using Xunit.Abstractions;
using Xunit.Sdk;

using Coffer.Api.Tests.Integration.Infra;

[assembly: Xunit.TestFramework("Coffer.Api.Tests.Integration.Infra.QueueTestFramework", "Api.Tests")]

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// xunit's own framework, plus one hook: when <c>COFFER_TEST_QUEUE_DIR</c> names a
/// directory, each test class is claimed in it (<see cref="ClassClaimQueue"/>) before it
/// runs, and a class another process holds is skipped without a trace in the results.
/// Without the variable it is xunit's framework unchanged.
/// </summary>
public sealed class QueueTestFramework : XunitTestFramework
{
    public QueueTestFramework(IMessageSink messageSink) : base(messageSink) { }

    protected override ITestFrameworkExecutor CreateExecutor(AssemblyName assemblyName)
    {
        // Throws when the variable is set and the directory is missing (fail loudly).
        var queue = ClassClaimQueue.FromEnvironment();
        return queue is null
            ? base.CreateExecutor(assemblyName)
            : new QueueExecutor(assemblyName, SourceInformationProvider, DiagnosticMessageSink, queue);
    }

    private sealed class QueueExecutor : XunitTestFrameworkExecutor
    {
        private readonly ClassClaimQueue _queue;

        public QueueExecutor(AssemblyName assemblyName, ISourceInformationProvider sourceInformationProvider,
            IMessageSink diagnosticMessageSink, ClassClaimQueue queue)
            : base(assemblyName, sourceInformationProvider, diagnosticMessageSink) => _queue = queue;

        // async void is xunit's signature. Nothing may escape it: an exception here would end on
        // the thread pool and the host would see a run that never finished. A failure while
        // preparing the run (discovery file, case collision) is written to error-<worker> and
        // sent to the sink as an error, and the run then carries no test cases, so no class runs
        // unclaimed; the assembly runner adds the failure to its aggregator when it finishes,
        // which reports it as a failed assembly cleanup.
        protected override async void RunTestCases(IEnumerable<IXunitTestCase> testCases,
            IMessageSink executionMessageSink, ITestFrameworkExecutionOptions executionOptions)
        {
            Exception? setup = null;
            var cases = new List<IXunitTestCase>();
            try
            {
                cases = testCases.ToList();
                _queue.WriteDiscovered(cases
                    .GroupBy(c => c.TestMethod.TestClass.Class.Name, StringComparer.Ordinal)
                    .Select(g => new KeyValuePair<string, int>(g.Key, g.Count())));
            }
            catch (Exception ex)
            {
                setup = ex;
                cases = [];
                _queue.TryWriteError(ex);
                executionMessageSink.OnMessage(new ErrorMessage(Array.Empty<ITestCase>(), ex));
            }

            try
            {
                using var runner = new QueueAssemblyRunner(TestAssembly, cases, DiagnosticMessageSink,
                    executionMessageSink, executionOptions, _queue, setup);
                await runner.RunAsync();
            }
            catch (Exception ex)
            {
                // RunAsync sends the host's "assembly finished" message from its own finally, and
                // the host waits for it. An exception that reaches here came from before that
                // point (or from the runner itself), so the message will never come: leave the
                // cause, then end the process instead of letting the host hang to a timeout.
                _queue.TryWriteError(ex);
                executionMessageSink.OnMessage(new ErrorMessage(Array.Empty<ITestCase>(), ex));
                Environment.FailFast("The queue's assembly runner failed before the run began: " + ex);
            }
        }
    }

    private sealed class QueueAssemblyRunner : XunitTestAssemblyRunner
    {
        private readonly ClassClaimQueue _queue;

        // No logic here: a constructor that throws never reaches RunAsync, and the host would
        // wait for an "assembly finished" message nothing sends. Everything that can fail runs
        // inside RunAsync's own try/finally.
        public QueueAssemblyRunner(ITestAssembly testAssembly, IEnumerable<IXunitTestCase> testCases,
            IMessageSink diagnosticMessageSink, IMessageSink executionMessageSink,
            ITestFrameworkExecutionOptions executionOptions, ClassClaimQueue queue, Exception? setupFailure)
            : base(testAssembly, testCases, diagnosticMessageSink, executionMessageSink, executionOptions)
        {
            _queue = queue;
            _failure = setupFailure;
        }

        // xunit clears the aggregator when the collections are done and then reports what is
        // added in BeforeTestAssemblyFinishedAsync as a failed assembly cleanup, so a failure
        // kept here is added there, not before.
        private Exception? _failure;

        // Collections in order.txt order (a collection ranks as its earliest class), so the
        // longest classes are offered to the workers first. A failure computing the order is
        // kept, not thrown: the run still ends cleanly (in the default order) and fails.
        protected override async Task AfterTestAssemblyStartingAsync()
        {
            await base.AfterTestAssemblyStartingAsync();
            try
            {
                var rank = TestCases
                    .GroupBy(c => c.TestMethod.TestClass.TestCollection.UniqueID)
                    .ToDictionary(g => g.Key, g => g.Min(c => _queue.Rank(c.TestMethod.TestClass.Class.Name)));
                TestCollectionOrderer = new RankOrderer(rank);
            }
            catch (Exception ex)
            {
                _failure ??= ex;
                _queue.TryWriteError(ex);
            }
        }

        protected override async Task BeforeTestAssemblyFinishedAsync()
        {
            await base.BeforeTestAssemblyFinishedAsync();
            if (_failure is not null) Aggregator.Add(_failure);
        }

        private sealed class RankOrderer(Dictionary<Guid, int> rank) : ITestCollectionOrderer
        {
            public IEnumerable<ITestCollection> OrderTestCollections(IEnumerable<ITestCollection> testCollections) =>
                testCollections.OrderBy(c => rank.TryGetValue(c.UniqueID, out var r) ? r : -1);
        }

        protected override Task<RunSummary> RunTestCollectionAsync(IMessageBus messageBus,
            ITestCollection testCollection, IEnumerable<IXunitTestCase> testCases,
            CancellationTokenSource cancellationTokenSource) =>
            new QueueCollectionRunner(testCollection, testCases, DiagnosticMessageSink, messageBus,
                TestCaseOrderer, new ExceptionAggregator(Aggregator), cancellationTokenSource,
                _queue).RunAsync();
    }

    private sealed class QueueCollectionRunner : XunitTestCollectionRunner
    {
        private readonly ClassClaimQueue _queue;

        public QueueCollectionRunner(ITestCollection testCollection, IEnumerable<IXunitTestCase> testCases,
            IMessageSink diagnosticMessageSink, IMessageBus messageBus, ITestCaseOrderer testCaseOrderer,
            ExceptionAggregator aggregator, CancellationTokenSource cancellationTokenSource,
            ClassClaimQueue queue)
            : base(testCollection, testCases, diagnosticMessageSink, messageBus, testCaseOrderer,
                aggregator, cancellationTokenSource)
            => _queue = queue;

        private Exception? _queueFailure;

        protected override async Task BeforeTestCollectionFinishedAsync()
        {
            await base.BeforeTestCollectionFinishedAsync();
            if (_queueFailure is not null) Aggregator.Add(_queueFailure);
        }

        protected override async Task<RunSummary> RunTestClassesAsync()
        {
            var summary = new RunSummary();
            // A collection whose fixture failed to start fails every class in it at once, so this
            // worker would drain the shared queue of them in moments and hide the real results.
            // It claims nothing and carries the fixture's failure out instead (the aggregator is
            // cleared when this returns), leaving the classes to the workers whose fixture started.
            var blockedBy = Aggregator.HasExceptions ? Aggregator.ToException() : null;
            var byClass = TestCases
                .GroupBy(c => c.TestMethod.TestClass.Class.Name, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);

            // A queue file error is kept and added to the aggregator once the collection's fixtures
            // are disposed (BeforeTestCollectionFinishedAsync): xunit clears the aggregator when
            // the classes are done, then reports what is left as a failed collection cleanup. So
            // teardown and the end-of-run checks still run, and the run fails.
            await _queue.RunClaimedAsync(byClass.Keys,
                async name =>
                {
                    var group = byClass[name];
                    var testClass = group[0].TestMethod.TestClass;
                    var result = await RunTestClassAsync(testClass, (IReflectionTypeInfo)testClass.Class, group);
                    summary.Aggregate(result);
                    return (result.Total, result.Failed);
                },
                () => CancellationTokenSource.IsCancellationRequested,
                ex => _queueFailure ??= ex, blockedBy);
            return summary;
        }
    }
}
